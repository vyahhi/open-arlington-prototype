import * as THREE from "three";

const noiseGLSL = `
float arHash(vec2 p){p=mod(p,289.);return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float arNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(arHash(i),arHash(i+vec2(1,0)),f.x),mix(arHash(i+vec2(0,1)),arHash(i+vec2(1)),f.x),f.y);}
float arLine(float p,float period,float width){float d=abs(mod(p+period*.5,period)-period*.5);float aa=max(fwidth(p),.008);return 1.-smoothstep(width,width+aa,d);}
`;

// Analytic patterns use world feet and derivative filtering: no remote imagery, seams or giant textures.
export function surfaceMaterial(kind, color) {
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 1,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = "varying vec3 arWorld;\n" + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <worldpos_vertex>",
      `#include <worldpos_vertex>
      vec4 arPoint=vec4(transformed,1.);
      #ifdef USE_INSTANCING
      arPoint=instanceMatrix*arPoint;
      #endif
      arWorld=(modelMatrix*arPoint).xyz;`,
    );
    shader.fragmentShader =
      "varying vec3 arWorld;\n" + noiseGLSL + shader.fragmentShader;
    const detail =
      {
        asphalt: `float grain=arNoise(arWorld.xz*9.); float repair=arNoise(arWorld.xz*.035);
        float detail=1.-smoothstep(.15,1.4,length(fwidth(arWorld.xz*9.)));
        diffuseColor.rgb*=.93+.07*grain*detail+.09*repair;
        float crack=pow(1.-abs(arNoise(arWorld.xz*.45)*2.-1.),45.);
        diffuseColor.rgb*=1.-.035*crack*(1.-smoothstep(.3,.6,repair));`,
        concrete: `float seams=max(arLine(arWorld.x,5.,.025),arLine(arWorld.z,5.,.025));
        float tile=arHash(floor(arWorld.xz/5.));
        diffuseColor.rgb*=.92+.11*tile+.05*arNoise(arWorld.xz*8.);
        diffuseColor.rgb*=1.-seams*.30;`,
        grass: `float broad=arNoise(arWorld.xz*.065); float blades=arNoise(arWorld.xz*5.);
        diffuseColor.rgb*=.82+.24*broad+.10*blades;`,
        stone: `float joints=max(arLine(arWorld.x,3.,.025),arLine(arWorld.z,3.,.025));
        diffuseColor.rgb*=(.88+.17*arNoise(arWorld.xz*6.))*(1.-.24*joints);`,
        water: `vec3 eye=normalize(cameraPosition-arWorld);float fres=pow(1.-max(eye.y,0.),3.);
        float ripple=sin(arWorld.x*.72+sin(arWorld.z*.18)*2.)*sin(arWorld.z*.91+arWorld.x*.16);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.34,.51,.63),fres*.65)*(1.+ripple*.035);`,
        leaf: `float dapple=arNoise(vec2(arWorld.x*2.3+arWorld.y*.7,arWorld.z*2.7-arWorld.y*.5));
        diffuseColor.rgb*=.72+.48*dapple;`,
      }[kind] ?? "";
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <color_fragment>",
      "#include <color_fragment>\n" + detail,
    );
  };
  material.customProgramCacheKey = () => "ar-surface-v1-" + kind;
  return material;
}

export function buildingMaterial() {
  const walk = { value: 0 },
    natural = { value: 1 };
  const paints = [
    "#e1dfcf",
    "#acb7af",
    "#d6c7a7",
    "#b8c6cb",
    "#d7d1c0",
    "#8a9b91",
    "#c8bdaf",
  ].map((c) => new THREE.Color(c));
  const brick = new THREE.Color("#9b6652"),
    roof = new THREE.Color("#555a5a");
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.93,
    side: THREE.DoubleSide,
  });
  material.userData.walk = walk;
  material.userData.natural = natural;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      arWalk: walk,
      arNatural: natural,
      arPaints: { value: paints },
      arBrick: { value: brick },
      arRoof: { value: roof },
    });
    shader.vertexShader =
      "attribute vec2 facadeUV; attribute vec4 facadeInfo; varying vec2 arUV; varying vec4 arInfo;\n" +
      shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\narUV=facadeUV;arInfo=facadeInfo;",
    );
    shader.fragmentShader =
      `uniform float arWalk,arNatural;uniform vec3 arPaints[7],arBrick,arRoof;varying vec2 arUV;varying vec4 arInfo;\n` +
      noiseGLSL +
      shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      if(arWalk>.5 && arInfo.w>1.){
        float grain=arNoise(arUV*7.);
        if(arInfo.x>.5){
          float shingles=max(arLine(arUV.y,.65,.017),arLine(arUV.x+floor(arUV.y/.65)*.6,1.2,.012));
          vec3 roofColor=arRoof*(.90+arInfo.y*.25);
          diffuseColor.rgb=mix(diffuseColor.rgb,roofColor,arNatural)*(.94+.10*grain)*(1.-.16*shingles);
        }else{
          vec3 paint=arPaints[int(clamp(floor(arInfo.y*7.),0.,6.))];
          float materialPattern=1.;
          if(arInfo.z>.5){
            vec2 b=vec2(arUV.x+mod(floor(arUV.y/.24),2.)*.38,arUV.y);
            float mortar=max(arLine(b.x,.76,.018),arLine(b.y,.24,.014));
            paint=arBrick*(.78+.36*arHash(floor(b/vec2(.76,.24))+arInfo.y*100.));
            materialPattern=1.-mortar*.35;
          }else{
            float siding=arLine(arUV.y,.48,.018);
            materialPattern=(1.-siding*.17)*(.96+.05*grain);
          }
          float foot=mix(.68,1.,smoothstep(0.,3.,arUV.y));
          float eave=1.-.20*exp(-max(0.,arInfo.w-arUV.y)*1.4);
          diffuseColor.rgb=mix(diffuseColor.rgb,paint,arNatural)*materialPattern*foot*eave;
        }
      }
    `,
    );
  };
  material.customProgramCacheKey = () => "ar-facades-v1";
  return material;
}

export function createSky() {
  const sun = new THREE.Vector3(-0.55, 0.78, 0.35).normalize();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        sun: { value: sun },
        high: { value: new THREE.Color("#79a9cf") },
        low: { value: new THREE.Color("#e3e7df") },
      },
      vertexShader: `varying vec3 ray;void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `uniform vec3 sun,high,low;varying vec3 ray;
      ${noiseGLSL.replace(/float arLine[\s\S]*?\n/, "")}
      void main(){vec3 d=normalize(ray);float h=max(d.y,0.);
        vec3 c=mix(low,high,pow(h,.48));float mu=max(0.,dot(d,sun));
        c+=vec3(.19,.15,.09)*pow(mu,12.);c+=vec3(2.5,2.2,1.7)*smoothstep(.9995,.9998,mu);
        vec2 p=d.xz/max(.16,d.y)*2.4;
        float n=arNoise(p)*.55+arNoise(p*2.1)*.30+arNoise(p*4.3)*.15;
        float clouds=smoothstep(.51,.73,n)*smoothstep(.05,.22,h)*.62;
        c=mix(c,vec3(.91,.92,.90),clouds);gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  );
  sky.scale.setScalar(8000);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  sky.visible = false;
  return { sky, sun };
}
