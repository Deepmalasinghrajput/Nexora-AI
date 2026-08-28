from datetime import datetime
from pathlib import Path
import uuid

from sqlalchemy import create_engine, Column, Integer, String, Text, DateTime, Boolean, ForeignKey, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

Path("data").mkdir(exist_ok=True)

DATABASE_URL = "sqlite:///data/chatbot_memory.db"

engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False}
)

SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
Base = declarative_base()


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True, nullable=False)
    name = Column(String, default="")
    password_hash = Column(String, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)


class Conversation(Base):
    __tablename__ = "conversations"

    id = Column(Integer, primary_key=True, index=True)
    thread_id = Column(String, unique=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), index=True, nullable=True)
    title = Column(String, default="New Chat")
    pinned = Column(Boolean, default=False)
    share_id = Column(String, unique=True, index=True, nullable=True)
    is_shared = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow)


class ChatMessage(Base):
    __tablename__ = "chat_messages"

    id = Column(Integer, primary_key=True, index=True)
    thread_id = Column(String, index=True)
    role = Column(String)
    content = Column(Text)
    model = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class LongTermMemory(Base):
    __tablename__ = "long_term_memory"

    id = Column(Integer, primary_key=True, index=True)
    thread_id = Column(String, index=True)
    memory = Column(Text)
    created_at = Column(DateTime, default=datetime.utcnow)


def _run_light_migrations():
    """
    SQLAlchemy's create_all() only creates tables that don't exist yet — it never
    adds new columns to a table that's already on disk. If this database file was
    created by an earlier version of this schema, add the missing columns here
    instead of crashing with "no such column".
    """

    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())

    required_columns = {
        "users": {
            "email": "VARCHAR",
            "name": "VARCHAR",
            "password_hash": "VARCHAR",
            "created_at": "DATETIME",
        },
        "conversations": {
            "user_id": "INTEGER",
            "title": "VARCHAR",
            "pinned": "BOOLEAN",
            "share_id": "VARCHAR",
            "is_shared": "BOOLEAN",
            "created_at": "DATETIME",
            "updated_at": "DATETIME",
        },
        "chat_messages": {
            "model": "VARCHAR",
        },
    }

    with engine.begin() as conn:
        for table_name, columns in required_columns.items():
            if table_name not in existing_tables:
                continue  # create_all() already made this table with the full schema

            existing_columns = {c["name"] for c in inspector.get_columns(table_name)}

            for col_name, col_type in columns.items():
                if col_name not in existing_columns:
                    conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_type}"))


def init_db():
    Base.metadata.create_all(bind=engine)
    _run_light_migrations()


# --------------------------------------------------------------------------
# Users / auth
# --------------------------------------------------------------------------

def create_user(email: str, name: str, password_hash: str):
    db = SessionLocal()

    try:
        existing = db.query(User).filter(User.email == email).first()

        if existing:
            raise ValueError("An account with this email already exists.")

        user = User(
            email=email,
            name=name,
            password_hash=password_hash,
            created_at=datetime.utcnow()
        )

        db.add(user)
        db.commit()
        db.refresh(user)

        return {"id": user.id, "email": user.email, "name": user.name}

    finally:
        db.close()


def get_user_by_email(email: str):
    db = SessionLocal()

    try:
        return db.query(User).filter(User.email == email).first()

    finally:
        db.close()


def get_user_by_id(user_id: int):
    db = SessionLocal()

    try:
        return db.query(User).filter(User.id == user_id).first()

    finally:
        db.close()


# --------------------------------------------------------------------------
# Conversations (scoped per user)
# --------------------------------------------------------------------------

def create_or_update_conversation(thread_id: str, first_message: str | None = None, user_id: int | None = None):
    db = SessionLocal()

    try:
        conversation = (
            db.query(Conversation)
            .filter(Conversation.thread_id == thread_id)
            .first()
        )

        if not conversation:
            title = "New Chat"

            if first_message:
                title = first_message.strip()[:40]
                if len(first_message.strip()) > 40:
                    title += "..."

            conversation = Conversation(
                thread_id=thread_id,
                user_id=user_id,
                title=title,
                created_at=datetime.utcnow(),
                updated_at=datetime.utcnow()
            )

            db.add(conversation)

        else:
            conversation.updated_at = datetime.utcnow()
            if user_id is not None and conversation.user_id is None:
                conversation.user_id = user_id

        db.commit()

    finally:
        db.close()


def list_conversations(user_id: int | None = None):
    db = SessionLocal()

    try:
        query = db.query(Conversation)

        if user_id is not None:
            query = query.filter(Conversation.user_id == user_id)

        return (
            query
            .order_by(Conversation.pinned.desc(), Conversation.updated_at.desc())
            .all()
        )

    finally:
        db.close()


def conversation_belongs_to_user(thread_id: str, user_id: int) -> bool:
    db = SessionLocal()

    try:
        conversation = (
            db.query(Conversation)
            .filter(Conversation.thread_id == thread_id)
            .first()
        )

        if not conversation:
            # New / not-yet-created thread ids are allowed (first message on a new chat).
            return True

        return conversation.user_id == user_id

    finally:
        db.close()


def delete_conversation(thread_id: str, user_id: int) -> bool:
    db = SessionLocal()

    try:
        conversation = (
            db.query(Conversation)
            .filter(Conversation.thread_id == thread_id, Conversation.user_id == user_id)
            .first()
        )

        if not conversation:
            return False

        db.query(ChatMessage).filter(ChatMessage.thread_id == thread_id).delete()
        db.query(LongTermMemory).filter(LongTermMemory.thread_id == thread_id).delete()
        db.delete(conversation)
        db.commit()

        return True

    finally:
        db.close()


def set_conversation_pinned(thread_id: str, user_id: int, pinned: bool):
    db = SessionLocal()

    try:
        conversation = (
            db.query(Conversation)
            .filter(Conversation.thread_id == thread_id, Conversation.user_id == user_id)
            .first()
        )

        if not conversation:
            return None

        conversation.pinned = pinned
        db.commit()

        return pinned

    finally:
        db.close()


def create_share_link(thread_id: str, user_id: int):
    db = SessionLocal()

    try:
        conversation = (
            db.query(Conversation)
            .filter(Conversation.thread_id == thread_id, Conversation.user_id == user_id)
            .first()
        )

        if not conversation:
            return None

        if not conversation.share_id:
            conversation.share_id = str(uuid.uuid4())

        conversation.is_shared = True
        db.commit()

        return conversation.share_id

    finally:
        db.close()


def revoke_share_link(thread_id: str, user_id: int) -> bool:
    db = SessionLocal()

    try:
        conversation = (
            db.query(Conversation)
            .filter(Conversation.thread_id == thread_id, Conversation.user_id == user_id)
            .first()
        )

        if not conversation:
            return False

        conversation.is_shared = False
        conversation.share_id = None
        db.commit()

        return True

    finally:
        db.close()


def get_shared_conversation(share_id: str):
    db = SessionLocal()

    try:
        return (
            db.query(Conversation)
            .filter(Conversation.share_id == share_id, Conversation.is_shared == True)  # noqa: E712
            .first()
        )

    finally:
        db.close()


def save_chat_message(thread_id: str, role: str, content: str, model: str | None = None):
    db = SessionLocal()

    try:
        msg = ChatMessage(
            thread_id=thread_id,
            role=role,
            content=content,
            model=model,
            created_at=datetime.utcnow()
        )

        db.add(msg)

        conversation = (
            db.query(Conversation)
            .filter(Conversation.thread_id == thread_id)
            .first()
        )

        if conversation:
            conversation.updated_at = datetime.utcnow()

        db.commit()

    finally:
        db.close()


def get_chat_history(thread_id: str):
    db = SessionLocal()

    try:
        return (
            db.query(ChatMessage)
            .filter(ChatMessage.thread_id == thread_id)
            .order_by(ChatMessage.created_at.asc())
            .all()
        )

    finally:
        db.close()


def save_memory(thread_id: str, memory: str):
    db = SessionLocal()

    try:
        item = LongTermMemory(
            thread_id=thread_id,
            memory=memory,
            created_at=datetime.utcnow()
        )

        db.add(item)
        db.commit()

        return "Memory saved successfully."

    finally:
        db.close()


def search_memory(thread_id: str, query: str):
    db = SessionLocal()

    try:
        memories = (
            db.query(LongTermMemory)
            .filter(LongTermMemory.thread_id == thread_id)
            .order_by(LongTermMemory.created_at.desc())
            .limit(20)
            .all()
        )

        if not memories:
            return "No saved memory found."

        return "\n".join([f"- {m.memory}" for m in memories])

    finally:
        db.close()