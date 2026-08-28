import os
import re
from datetime import datetime, timedelta

import bcrypt
from fastapi import Request
from jose import jwt, JWTError

SECRET_KEY = os.getenv("SESSION_SECRET_KEY", "nexoraai-dev-secret-change-me")
ALGORITHM = "HS256"
SESSION_COOKIE_NAME = "nexora_session"
SESSION_EXPIRE_DAYS = 7

EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def is_valid_email(email: str) -> bool:
    return bool(EMAIL_REGEX.match((email or "").strip()))


def hash_password(password: str) -> str:
    """
    Hash a password with bcrypt directly (no passlib).
    bcrypt has a hard 72-byte input limit, so we truncate safely.
    """
    pw_bytes = password.encode("utf-8")[:72]
    hashed = bcrypt.hashpw(pw_bytes, bcrypt.gensalt())
    return hashed.decode("utf-8")


def verify_password(plain_password: str, password_hash: str) -> bool:
    """
    Verify a plaintext password against a bcrypt hash.
    Returns False (never raises) if anything about the hash is malformed.
    """
    try:
        pw_bytes = plain_password.encode("utf-8")[:72]
        return bcrypt.checkpw(pw_bytes, password_hash.encode("utf-8"))
    except Exception:
        return False


def create_session_token(user_id: int, email: str) -> str:
    expire = datetime.utcnow() + timedelta(days=SESSION_EXPIRE_DAYS)

    payload = {
        "sub": str(user_id),
        "email": email,
        "exp": expire
    }

    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def decode_session_token(token: str):
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except JWTError:
        return None


def get_current_user_id(request: Request):
    """
    Returns the authenticated user's id, or None if there is no valid session cookie.
    """

    token = request.cookies.get(SESSION_COOKIE_NAME)

    if not token:
        return None

    payload = decode_session_token(token)

    if not payload:
        return None

    try:
        return int(payload["sub"])
    except (KeyError, ValueError, TypeError):
        return None


def set_session_cookie(response, user_id: int, email: str):
    token = create_session_token(user_id, email)

    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        max_age=SESSION_EXPIRE_DAYS * 24 * 60 * 60,
        path="/"
    )


def clear_session_cookie(response):
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")