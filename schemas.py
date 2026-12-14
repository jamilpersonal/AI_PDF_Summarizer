"""Request and response shapes."""
from __future__ import annotations

import json
from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.models import Document


class UserCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: EmailStr


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"


class NoteSection(BaseModel):
    heading: str
    points: list[str]


class DocumentOut(BaseModel):
    id: int
    filename: str
    page_count: int
    word_count: int
    engine: str
    summary: str
    notes: list[NoteSection]
    key_terms: list[str]
    created_at: datetime

    @classmethod
    def from_document(cls, doc: Document) -> "DocumentOut":
        return cls(
            id=doc.id,
            filename=doc.filename,
            page_count=doc.page_count,
            word_count=doc.word_count,
            engine=doc.engine,
            summary=doc.summary,
            notes=json.loads(doc.notes_json or "[]"),
            key_terms=json.loads(doc.key_terms_json or "[]"),
            created_at=doc.created_at,
        )
