import unittest

from pydantic import ValidationError

from models import NoteInput, WorkspaceInput


class InputTests(unittest.TestCase):
    def test_empty_body_and_trimmed_title(self):
        item = NoteInput(title="  Tree ", body="")
        self.assertEqual((item.title, item.body), ("Tree", ""))

    def test_unsafe_links(self):
        for link in ("file:///notes", "https://user:pw@example.org", "javascript:alert(1)"):
            with self.assertRaises(ValidationError):
                NoteInput(title="A", body="", source_url=link)

    def test_blank_and_nul(self):
        for bad in ("", "\n\t ", "a\0b"):
            with self.assertRaises(ValidationError):
                NoteInput(title=bad, body="")
            with self.assertRaises(ValidationError):
                WorkspaceInput(name=bad)

    def test_tags_are_ordered_and_unique(self):
        item = NoteInput(title="A", body="", tags=["CS", "cs ", " Linear   Algebra "])
        self.assertEqual(item.tags, ["cs", "linear algebra"])

    def test_tag_limits(self):
        for tags in (["tag"]*13, ["   "], ["a,b"], ["a\0b"]):
            with self.assertRaises(ValidationError):
                NoteInput(title="A", body="", tags=tags)
