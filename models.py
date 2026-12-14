from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, SecretStr, field_validator

Identifier = Annotated[int, Field(gt=0, le=2**63 - 1)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @field_validator("*", mode="before")
    @classmethod
    def reject_nul(cls, value):
        if isinstance(value, str) and "\x00" in value:
            raise ValueError("Invalid character")
        return value


class Credentials(Input):
    username: str = Field(pattern=r"^[a-zA-Z0-9_]{3,32}$")
    password: SecretStr = Field(min_length=12, max_length=128)

    @field_validator("username")
    @classmethod
    def lowercase(cls, value):
        return value.lower()


class WorkspaceInput(Input):
    name: str = Field(max_length=60)

    @field_validator("name")
    @classmethod
    def clean(cls, value):
        if not value.strip():
            raise ValueError("Enter a workspace name")
        return value.strip()


class NoteInput(Input):
    title: str = Field(max_length=200)
    body: str = Field(max_length=100_000)
    tags: list[str] = Field(default_factory=list, max_length=12)
    source_url: HttpUrl | None = None

    @field_validator("title")
    @classmethod
    def normalize(cls, value):
        if not value.strip():
            raise ValueError("Enter a title")
        return value.strip()

    @field_validator("tags")
    @classmethod
    def normalize_tags(cls, values):
        tags = [" ".join(value.casefold().split()) for value in values]
        if any(not 1 <= len(tag) <= 32 or "," in tag or "\x00" in tag for tag in tags):
            raise ValueError("Invalid tag")
        return list(dict.fromkeys(tags))

    @field_validator("source_url")
    @classmethod
    def reject_credentials(cls, url):
        if url and (url.username or url.password):
            raise ValueError("Remove credentials from the link")
        return url

    def params(self):
        return self.title, self.body, self.tags, str(self.source_url) if self.source_url else None


class Note(NoteInput):
    filename: str | None = None
    id: int
    workspace_id: int
    updated_at: datetime
