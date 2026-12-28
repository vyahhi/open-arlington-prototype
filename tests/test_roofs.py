"""Regression checks for supported/rejected roof shapes, using synthetic returns."""
import sys
import unittest
from pathlib import Path
import numpy as np
from shapely.geometry import box

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scripts'))
from derive_roofs import fit_gable, ORIGIN


class RoofFittingTests(unittest.TestCase):
    def cloud(self, kind):
        x, y = np.meshgrid(np.linspace(-18, 18, 25), np.linspace(-13, 13, 21))
        rng = np.random.default_rng(142)
        z = 100 - .5*np.abs(y) if kind == 'gable' else np.full_like(x, 100)
        z += rng.normal(0, .12, size=z.shape)
        points = np.column_stack([x.ravel()+20, y.ravel()+15, z.ravel()])
        geom = box(ORIGIN[0], ORIGIN[1], ORIGIN[0]+40, ORIGIN[1]+30)
        return points, geom

    def test_two_sided_gable_is_recovered(self):
        points, geom = self.cloud('gable')
        model = fit_gable(points, geom, 25)
        self.assertIsNotNone(model)
        self.assertAlmostEqual(abs(model['normal'][1]), 1, places=4)
        self.assertAlmostEqual(model['left'], .5, delta=.05)
        self.assertAlmostEqual(model['right'], .5, delta=.05)
        self.assertLess(model['held_out_p90_ft'], .5)

    def test_flat_roof_does_not_acquire_an_invented_pitch(self):
        points, geom = self.cloud('flat')
        self.assertIsNone(fit_gable(points, geom, 25))

    def test_sparse_and_low_roofs_are_rejected(self):
        points, geom = self.cloud('gable')
        self.assertIsNone(fit_gable(points[:30], geom, 25))
        self.assertIsNone(fit_gable(points, geom, 10))


if __name__ == '__main__':
    unittest.main()
