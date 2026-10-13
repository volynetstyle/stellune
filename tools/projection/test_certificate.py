"""Regression tests for the supplied exact-rational generator and verifier."""
import copy
import json
from pathlib import Path
import unittest

from synthesizer import synthesize
from verifier import check


class CertificateTests(unittest.TestCase):
    def setUp(self):
        root = Path(__file__).parent
        self.requirements = json.loads((root / "example_requirements.json").read_text())
        self.example = json.loads((root / "example_certificate.json").read_text())

    def test_example_and_regeneration_match(self):
        generated = synthesize(self.requirements)
        self.assertEqual(generated, self.example)
        self.assertTrue(check(generated, self.requirements)["valid"])

    def test_modified_model_and_guarantees_are_rejected(self):
        for group, key, value in [
            ("model", "a", "1/4"),
            ("model", "epsilon", "1/64"),
            ("certificate", "anisotropy_bound", "1"),
            ("certificate", "total_ray_error_rad", "0"),
            ("certificate", "valid_for", "float32"),
        ]:
            changed = copy.deepcopy(self.example)
            changed[group][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                check(changed, self.requirements)

    def test_trusted_requirement_mismatch_is_rejected(self):
        trusted = {**self.requirements, "half_fov_tan": "1/2"}
        with self.assertRaises(ValueError):
            check(self.example, trusted)

    def test_unsat_is_limited_to_the_declared_class(self):
        requirements = {**self.requirements, "max_anisotropy": "1"}
        result = synthesize(requirements)
        self.assertEqual(result["status"], "UNSAT_IN_DECLARED_CERTIFICATE_CLASS")
        self.assertTrue(check(result, requirements)["valid"])


if __name__ == "__main__":
    unittest.main()
