import unittest
from dataclasses import FrozenInstanceError

from notes import NoteStore


class NoteStoreTests(unittest.TestCase):
    def test_unknown_id_returns_none(self):
        store = NoteStore()

        self.assertIsNone(store.get(42))

    def test_create_and_read_note(self):
        store = NoteStore()

        note_id = store.create(title="  Graphs  ", body="")
        saved = store.get(note_id)

        self.assertIsNotNone(saved)
        self.assertEqual(saved.id, note_id)
        self.assertEqual(saved.title, "Graphs")
        self.assertEqual(saved.body, "")

    def test_duplicate_titles_have_independent_ids_and_bodies(self):
        store = NoteStore()
        first = store.create("OS", "Scheduling")
        second = store.create("OS", "Paging")
        self.assertNotEqual(first, second)
        self.assertEqual(store.get(first).body, "Scheduling")
        self.assertEqual(store.get(second).body, "Paging")
        self.assertEqual([n.id for n in store.list_notes()], [second, first])

    def test_blank_titles_do_not_change_saved_notes(self):
        store = NoteStore()
        key = store.create("OS", "Memory")
        before = store.list_notes()
        for title in ("", "  ", "\t\n "):
            with self.subTest(title=title):
                with self.assertRaises(ValueError):
                    store.create(title, "New")
                with self.assertRaises(ValueError):
                    store.update(key, title, "Changed")
                self.assertEqual(store.list_notes(), before)

    def test_preserves_unicode_and_whitespace(self):
        store = NoteStore()
        body = "  λ → β\n\tनमस्ते\n"
        key = store.create("Unicode", body)
        self.assertEqual(store.get(key).body, body)
        self.assertEqual(store.update(key, "  Revised  ", body).body, body)
        self.assertEqual(store.get(key).title, "Revised")

    def test_returned_values_cannot_change_store(self):
        store = NoteStore()
        key = store.create("Private", "First")
        with self.assertRaises(FrozenInstanceError):
            store.get(key).title = "Changed"
        store.list_notes().clear()
        self.assertEqual(store.get(key).title, "Private")

    def test_deleted_ids_stay_missing(self):
        store = NoteStore()
        key = store.create("A", "")
        self.assertTrue(store.delete(key))
        self.assertFalse(store.delete(key))
        self.assertIsNone(store.update(key, "B", ""))
        self.assertEqual(store.list_notes(), [])
        self.assertNotEqual(store.create("C", ""), key)
        self.assertIsNone(store.get(key))
