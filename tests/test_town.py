import sys
import unittest
from pathlib import Path
from shapely.geometry import Point
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from town_data import esri_polygon, normalized_height


class TownNormalizationTests(unittest.TestCase):
    def test_top_is_an_elevation_not_height(self):
        self.assertEqual(normalized_height({'BaseElev': 200, 'TopHeight': 230}),30)
        for a in [{'BaseElev': 200,'TopHeight': 0},{'BaseElev': None,'TopHeight': 230},{'BaseElev': 200,'TopHeight': 190}]:
            self.assertIsNone(normalized_height(a))

    def test_esri_holes_and_parts_survive_both_ring_windings(self):
        outer=[[0,0],[10,0],[10,10],[0,10],[0,0]]
        hole=[[3,3],[7,3],[7,7],[3,7],[3,3]]
        separate=[[20,0],[25,0],[25,5],[20,5],[20,0]]
        for rings in [[outer,hole,separate],[outer[::-1],hole[::-1],separate[::-1]]]:
            shape=esri_polygon({'rings':rings})
            self.assertEqual(shape.area,109)
            self.assertTrue(shape.contains(Point(1,1)))
            self.assertFalse(shape.contains(Point(5,5)))
            self.assertTrue(shape.contains(Point(22,2)))


if __name__=='__main__':
    unittest.main()
