from dataclasses import dataclass


@dataclass(frozen=True)
class Note:
    id: int
    title: str
    body: str

    def __post_init__(self) -> None:
        if not self.title:
            raise ValueError("Enter a title.")


class NoteStore:
    def __init__(self) -> None:
        self._notes: dict[int, Note] = {}
        self._next_id = 1

    def get(self, note_id: int) -> Note | None:
        """Return the saved note, or None if this store has no such ID."""
        return self._notes.get(note_id)

    def create(self, title: str, body: str) -> int:
        """Save a note with a trimmed title and unchanged body. Return its ID."""
        note = Note(self._next_id, title.strip(), body)
        self._notes[note.id] = note
        self._next_id += 1
        return note.id

    def list_notes(self) -> list[Note]:
        """Return newest creations first, regardless of edits."""
        return list(reversed(self._notes.values()))

    def update(self, note_id: int, title: str, body: str) -> Note | None:
        if note_id not in self._notes:
            return None
        note = Note(note_id, title.strip(), body)
        self._notes[note_id] = note
        return note

    def delete(self, note_id: int) -> bool:
        return self._notes.pop(note_id, None) is not None
