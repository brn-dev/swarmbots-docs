"""Verify that the methods page publishes one consistent catalog of measured diagrams."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from build import SCALES, publish_layers


class LayerTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.source = Path(temp.name) / "generated"
        self.target = Path(temp.name) / "published"
        self.models = [{"key": "policy", "shared": True}]
        self.records = []
        for slug in SCALES:
            folder = self.source / slug
            folder.mkdir(parents=True)
            self.records.append(dict(
                variant="policy", scale=slug + " NOP", width=120, height=60,
                role_parameters=dict(actor=10, critic=20, shared_encoder=5, next_obs_prediction=4),
                main_parameters=35, nop_parameters=4, nodes=[{"id": "public"}],
            ))
            (folder / "policy.svg").write_text('<svg viewBox="0 0 120 60"/>', encoding="utf-8")
            for ext in ("mmd", "dot", "md"):
                (folder / f"policy.{ext}").write_text(slug, encoding="utf-8")

    def publish(self) -> list[dict]:
        (self.source / "diagrams.json").write_text(json.dumps(self.records), encoding="utf-8")
        return publish_layers(self.source, self.target, self.models, required=True)

    def test_publishes_only_catalog_exports_and_omits_graph_data_from_page(self) -> None:
        (self.source / "index.html").write_text("Offline viewer", encoding="utf-8")
        (self.source / SCALES[0] / "obsolete.svg").touch()
        layers = self.publish()
        self.assertEqual([layer["slug"] for layer in layers], list(SCALES))
        self.assertNotIn("nodes", layers[0])
        self.assertEqual(json.loads((self.target / "diagrams.json").read_text(encoding="utf-8")), self.records)
        self.assertFalse((self.target / "index.html").exists())
        for slug in SCALES:
            self.assertEqual({f.name for f in (self.target / slug).iterdir()},
                             {"policy.svg", "policy.md", "policy.dot", "policy.mmd"})

    def test_missing_catalog_allowed_only_in_local_preview(self) -> None:
        self.assertEqual(publish_layers(self.source, self.target, self.models, required=False), [])
        with self.assertRaises(FileNotFoundError):
            publish_layers(self.source, self.target, self.models, required=True)

    def test_rejects_missing_or_duplicate_scales(self) -> None:
        self.records.pop()
        with self.assertRaisesRegex(ValueError, "Missing diagrams"):
            self.publish()
        self.records.append(self.records[0])
        with self.assertRaisesRegex(ValueError, "duplicate diagram"):
            self.publish()

    def test_rejects_wrong_role_counts_or_dimensions(self) -> None:
        first = self.records[0]
        for field in ("main_parameters", "nop_parameters", "width", "height"):
            self.records[0] = {**first, field: first[field] + 1}
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, "Inconsistent"):
                self.publish()
        self.records[0] = first
        self.models[0]["shared"] = False
        with self.assertRaisesRegex(ValueError, "parameter counts"):
            self.publish()

    def test_rejects_missing_export(self) -> None:
        (self.source / SCALES[0] / "policy.mmd").unlink()
        with self.assertRaises(FileNotFoundError):
            self.publish()
