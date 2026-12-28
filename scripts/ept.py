"""Spatially select publicly available USGS Entwine Point Tiles.

All ancestor levels are included: EPT stores disjoint point samples across
levels. Depth 10 is an explicit sampling limit, not a full-density claim.
"""
from concurrent.futures import ThreadPoolExecutor
import json
from fetch_sources import download, SOURCES

BASE = "https://s3-us-west-2.amazonaws.com/usgs-lidar-public/MA_CentralEastern_1_2021/"
MAX_DEPTH = 10


def selected_nodes(bounds):
    metadata = json.loads(download(BASE + "ept.json", "ept/ept.json").read_text())
    if metadata["srs"].get("horizontal") != "3857" or metadata["dataType"] != "laszip":
        raise ValueError("Unsupported EPT coordinate system or encoding")
    root = metadata["bounds"]
    def intersects(key):
        depth, x, y, z = map(int, key.split("-"))
        if depth > MAX_DEPTH:
            return False
        for axis, index in enumerate((x, y, z)):
            step = (root[axis+3]-root[axis]) / 2**depth
            lo = root[axis]+step*index
            hi = lo+step
            if hi < bounds[axis] or lo > bounds[axis+3]:
                return False
        return True
    pending, visited, nodes = ["0-0-0-0"], set(), {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        while pending:
            batch = [k for k in pending if k not in visited]
            visited.update(batch)
            def read(key):
                return json.loads(download(BASE + "ept-hierarchy/"+key+".json", "ept/hierarchy/"+key+".json").read_text())
            pending = []
            for hierarchy in pool.map(read, batch):
                for key, count in hierarchy.items():
                    if not intersects(key):
                        continue
                    if count == -1:
                        if key not in visited:
                            pending.append(key)
                    elif count > 0:
                        nodes[key] = count
    data = {"base": BASE, "max_depth": MAX_DEPTH, "bounds": bounds, "nodes": nodes,
            "selected_node_points_before_clipping": sum(nodes.values()),
            "project": "MA_CentralEastern_1_2021", "sampling": "EPT ancestors through depth 10; not full density"}
    (SOURCES / "ept/selection.json").write_text(json.dumps(data, indent=2)+"\n")
    print(f"EPT: {len(nodes)} nodes, {sum(nodes.values()):,} selected points before clipping", flush=True)
    def fetch(key):
        return key, download(BASE + "ept-data/"+key+".laz", "ept/data/"+key+".laz")
    with ThreadPoolExecutor(max_workers=6) as pool:
        paths = []
        for i, item in enumerate(pool.map(fetch, sorted(nodes))):
            paths.append(item)
            if i % 25 == 0:
                print(f"EPT downloaded {i+1}/{len(nodes)} nodes", flush=True)
    return metadata, paths
