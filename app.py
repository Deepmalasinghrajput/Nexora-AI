from dotenv import load_dotenv
import os
import certifi

load_dotenv()

os.environ["SSL_CERT_FILE"] = certifi.where()
os.environ["REQUESTS_CA_BUNDLE"] = certifi.where()

import json
import uuid
from pathlib import Path

import uvicorn
from fastapi import FastAPI, Request, UploadFile, File, Form
from fastapi.responses import StreamingResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from langchain_core.messages import (
    HumanMessage,
    AIMessage,
    AIMessageChunk,
    ToolMessage
)

from agent import get_agent, normalize_model_name
from auth import (
    is_valid_email,
    hash_password,
    verify_password,
    get_current_user_id,
    set_session_cookie,
    clear_session_cookie,
)
from database import (
    init_db,
    save_chat_message,
    get_chat_history,
    create_or_update_conversation,
    list_conversations,
    conversation_belongs_to_user,
    delete_conversation,
    set_conversation_pinned,
    create_share_link,
    revoke_share_link,
    get_shared_conversation,
    create_user,
    get_user_by_email,
    get_user_by_id,
)

from rag import add_document_to_rag, delete_documents_for_thread
from tools import set_current_thread_id


app = FastAPI(title="NexoraAI")

templates = Jinja2Templates(directory="templates")

Path("uploads").mkdir(exist_ok=True)
Path("data").mkdir(exist_ok=True)
Path("static").mkdir(exist_ok=True)

# Mount /static so style.css and app.js (and anything else in static/) are served.
app.mount("/static", StaticFiles(directory="static"), name="static")

init_db()


# Two models from each provider, shown in the model picker and used to label
# saved chat messages / stream events with a friendly name.
MODEL_LABELS = {
    "gemini-2.5-flash": "Gemini 2.5 Flash",
    "gemini-2.5-pro": "Gemini 2.5 Pro",
    "llama-3.3-70b-versatile": "Llama 3.3 70B",
    "llama-3.1-8b-instant": "Llama 3.1 8B",
    "mistral-large-latest": "Mistral Large",
    "mistral-small-latest": "Mistral Small",
}


def unauthorized(message: str = "Not authenticated"):
    return JSONResponse({"success": False, "message": message}, status_code=401)


# ==========================================================================
# Pages
# ==========================================================================

@app.get("/")
async def home(request: Request):
    user_id = get_current_user_id(request)

    if not user_id:
        return RedirectResponse(url="/login", status_code=303)

    return templates.TemplateResponse(
        request=request,
        name="index.html",
        context={}
    )


@app.get("/login")
async def login_page(request: Request):
    if get_current_user_id(request):
        return RedirectResponse(url="/", status_code=303)

    return templates.TemplateResponse(
        request=request,
        name="login.html",
        context={}
    )


@app.get("/signup")
async def signup_page(request: Request):
    if get_current_user_id(request):
        return RedirectResponse(url="/", status_code=303)

    return templates.TemplateResponse(
        request=request,
        name="signup.html",
        context={}
    )


# ==========================================================================
# Auth API
# ==========================================================================

@app.post("/auth/signup")
async def signup(request: Request):
    try:
        data = await request.json()
    except Exception:
        return JSONResponse({"success": False, "message": "Invalid JSON body."}, status_code=400)

    name = (data.get("name") or "").strip()
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    if not name:
        return JSONResponse({"success": False, "message": "Please enter your name."}, status_code=400)

    if not is_valid_email(email):
        return JSONResponse({"success": False, "message": "Please enter a valid email address."}, status_code=400)

    if len(password) < 8:
        return JSONResponse({"success": False, "message": "Password must be at least 8 characters."}, status_code=400)

    if get_user_by_email(email):
        return JSONResponse({"success": False, "message": "An account with this email already exists."}, status_code=409)

    try:
        user = create_user(email=email, name=name, password_hash=hash_password(password))
    except ValueError as e:
        return JSONResponse({"success": False, "message": str(e)}, status_code=409)

    response = JSONResponse({
        "success": True,
        "user": {"id": user["id"], "email": user["email"], "name": user["name"]}
    })

    set_session_cookie(response, user_id=user["id"], email=user["email"])

    return response


@app.post("/auth/login")
async def login(request: Request):
    try:
        data = await request.json()
    except Exception:
        return JSONResponse({"success": False, "message": "Invalid JSON body."}, status_code=400)

    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    user = get_user_by_email(email)

    if not user or not verify_password(password, user.password_hash):
        return JSONResponse({"success": False, "message": "Incorrect email or password."}, status_code=401)

    response = JSONResponse({
        "success": True,
        "user": {"id": user.id, "email": user.email, "name": user.name}
    })

    set_session_cookie(response, user_id=user.id, email=user.email)

    return response


@app.post("/auth/logout")
async def logout():
    response = JSONResponse({"success": True})
    clear_session_cookie(response)
    return response


@app.get("/auth/me")
async def me(request: Request):
    user_id = get_current_user_id(request)

    if not user_id:
        return unauthorized()

    user = get_user_by_id(user_id)

    if not user:
        return unauthorized()

    return {
        "success": True,
        "user": {"id": user.id, "email": user.email, "name": user.name}
    }


# ==========================================================================
# Conversations / history (scoped to the logged-in user)
# ==========================================================================

@app.get("/conversations")
async def conversations(request: Request):
    user_id = get_current_user_id(request)

    if not user_id:
        return unauthorized()

    items = list_conversations(user_id=user_id)

    return {
        "conversations": [
            {
                "thread_id": item.thread_id,
                "title": item.title,
                "pinned": bool(item.pinned),
                "is_shared": bool(item.is_shared),
                "created_at": item.created_at.isoformat(),
                "updated_at": item.updated_at.isoformat()
            }
            for item in items
        ]
    }


@app.get("/history/{thread_id}")
async def history(thread_id: str, request: Request):
    user_id = get_current_user_id(request)

    if not user_id:
        return unauthorized()

    if not conversation_belongs_to_user(thread_id, user_id):
        return JSONResponse({"success": False, "message": "Conversation not found."}, status_code=404)

    messages = get_chat_history(thread_id)

    return {
        "messages": [
            {
                "role": msg.role,
                "content": msg.content,
                "model": msg.model,
                "model_label": MODEL_LABELS.get(msg.model, msg.model)
            }
            for msg in messages
        ]
    }


@app.delete("/conversations/{thread_id}")
async def delete_conversation_route(thread_id: str, request: Request):
    user_id = get_current_user_id(request)

    if not user_id:
        return unauthorized()

    deleted = delete_conversation(thread_id, user_id)

    if not deleted:
        return JSONResponse({"success": False, "message": "Conversation not found."}, status_code=404)

    # Best-effort cleanup of any uploaded-document embeddings tied to this chat.
    delete_documents_for_thread(thread_id)

    return {"success": True}


@app.post("/conversations/{thread_id}/pin")
async def pin_conversation_route(thread_id: str, request: Request):
    user_id = get_current_user_id(request)

    if not user_id:
        return unauthorized()

    try:
        data = await request.json()
    except Exception:
        data = {}

    pinned = bool(data.get("pinned", True))

    result = set_conversation_pinned(thread_id, user_id, pinned)

    if result is None:
        return JSONResponse({"success": False, "message": "Conversation not found."}, status_code=404)

    return {"success": True, "pinned": result}


@app.post("/conversations/{thread_id}/share")
async def share_conversation_route(thread_id: str, request: Request):
    user_id = get_current_user_id(request)

    if not user_id:
        return unauthorized()

    share_id = create_share_link(thread_id, user_id)

    if not share_id:
        return JSONResponse({"success": False, "message": "Conversation not found."}, status_code=404)

    share_url = str(request.base_url).rstrip("/") + f"/share/{share_id}"

    return {"success": True, "share_id": share_id, "share_url": share_url}


@app.delete("/conversations/{thread_id}/share")
async def unshare_conversation_route(thread_id: str, request: Request):
    user_id = get_current_user_id(request)

    if not user_id:
        return unauthorized()

    result = revoke_share_link(thread_id, user_id)

    if not result:
        return JSONResponse({"success": False, "message": "Conversation not found."}, status_code=404)

    return {"success": True}


# ==========================================================================
# Public share view (no login required)
# ==========================================================================

@app.get("/share/{share_id}")
async def share_page(share_id: str, request: Request):
    conversation = get_shared_conversation(share_id)

    if not conversation:
        return templates.TemplateResponse(
            request=request,
            name="share.html",
            context={"not_found": True, "title": None, "share_id": None},
            status_code=404
        )

    return templates.TemplateResponse(
        request=request,
        name="share.html",
        context={"not_found": False, "title": conversation.title, "share_id": share_id}
    )


@app.get("/api/share/{share_id}")
async def share_messages_api(share_id: str):
    conversation = get_shared_conversation(share_id)

    if not conversation:
        return JSONResponse({"success": False, "message": "This shared chat is unavailable."}, status_code=404)

    messages = get_chat_history(conversation.thread_id)

    return {
        "success": True,
        "title": conversation.title,
        "messages": [
            {
                "role": msg.role,
                "content": msg.content,
                "model_label": MODEL_LABELS.get(msg.model, msg.model)
            }
            for msg in messages
            if msg.role in ("user", "assistant")
        ]
    }


@app.post("/upload")
async def upload_document(
    request: Request,
    file: UploadFile = File(...),
    thread_id: str = Form(...)
):
    user_id = get_current_user_id(request)

    if not user_id:
        return unauthorized()

    if not conversation_belongs_to_user(thread_id, user_id):
        return JSONResponse({"success": False, "message": "Conversation not found."}, status_code=404)

    try:
        allowed_extensions = [".pdf", ".docx", ".txt", ".md", ".py", ".csv"]

        filename = file.filename or "uploaded_file"
        suffix = Path(filename).suffix.lower()

        if suffix not in allowed_extensions:
            return JSONResponse(
                {
                    "success": False,
                    "message": "Unsupported file type. Upload PDF, DOCX, TXT, MD, PY, or CSV."
                },
                status_code=400
            )

        file_id = str(uuid.uuid4())
        safe_filename = filename.replace(" ", "_")
        file_path = f"uploads/{file_id}_{safe_filename}"

        with open(file_path, "wb") as f:
            f.write(await file.read())

        create_or_update_conversation(thread_id, "Uploaded document", user_id=user_id)

        result = add_document_to_rag(
            file_path=file_path,
            thread_id=thread_id
        )

        return JSONResponse({
            "success": True,
            "message": f"Uploaded {result['filename']} and created {result['chunks']} chunks."
        })

    except Exception as e:
        return JSONResponse(
            {
                "success": False,
                "message": str(e)
            },
            status_code=500
        )


def sse_data(payload: dict) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


def should_stream_chunk(chunk, metadata) -> bool:
    """
    Only stream normal AI text chunks — never raw tool/search/RAG output.
    """

    metadata = metadata or {}

    node_name = str(metadata.get("langgraph_node", "")).lower()

    if "tool" in node_name:
        return False

    if isinstance(chunk, ToolMessage):
        return False

    if not isinstance(chunk, (AIMessage, AIMessageChunk)):
        return False

    if getattr(chunk, "tool_calls", None):
        return False

    if getattr(chunk, "invalid_tool_calls", None):
        return False

    additional_kwargs = getattr(chunk, "additional_kwargs", {}) or {}

    if additional_kwargs.get("tool_calls"):
        return False

    return True


def extract_text_from_chunk(chunk) -> str:
    content = getattr(chunk, "content", "")

    if not content:
        return ""

    if isinstance(content, str):
        return content

    if isinstance(content, list):
        text_parts = []

        for item in content:
            if isinstance(item, str):
                text_parts.append(item)

            elif isinstance(item, dict):
                if item.get("type") == "text" and isinstance(item.get("text"), str):
                    text_parts.append(item["text"])
                elif isinstance(item.get("text"), str):
                    text_parts.append(item["text"])
                elif isinstance(item.get("content"), str):
                    text_parts.append(item["content"])

        return "".join(text_parts)

    return ""


@app.post("/chat/stream")
async def chat_stream(request: Request):
    user_id = get_current_user_id(request)

    if not user_id:
        return unauthorized()

    try:
        data = await request.json()
    except Exception:
        return JSONResponse(
            {"error": "Invalid JSON body."},
            status_code=400
        )

    user_message = data.get("message", "")
    thread_id = data.get("thread_id", "default")
    selected_model = normalize_model_name(data.get("model"))

    if not user_message.strip():
        return JSONResponse(
            {"error": "Message is required."},
            status_code=400
        )

    if not conversation_belongs_to_user(thread_id, user_id):
        return JSONResponse(
            {"error": "Conversation not found."},
            status_code=404
        )

    agent = get_agent(selected_model)

    create_or_update_conversation(thread_id, user_message, user_id=user_id)
    save_chat_message(thread_id, "user", user_message)

    set_current_thread_id(thread_id)

    config = {
        "configurable": {
            "thread_id": thread_id
        }
    }

    def event_generator():
        final_answer = ""

        try:
            # Let the frontend know which model actually answered.
            yield sse_data({"model": selected_model, "model_label": MODEL_LABELS.get(selected_model, selected_model)})

            inputs = {
                "messages": [
                    HumanMessage(content=user_message)
                ]
            }

            for chunk, metadata in agent.stream(
                inputs,
                config=config,
                stream_mode="messages"
            ):
                if not should_stream_chunk(chunk, metadata):
                    continue

                token = extract_text_from_chunk(chunk)

                if token:
                    final_answer += token
                    yield sse_data({"token": token})

            if final_answer.strip():
                save_chat_message(thread_id, "assistant", final_answer, model=selected_model)

            yield sse_data({"done": True})

        except Exception as e:
            yield sse_data({"error": str(e)})
            yield sse_data({"done": True})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no"
        }
    )


if __name__ == "__main__":
    port = int(os.getenv("PORT", "8080"))
    uvicorn.run(
        "app:app",
        host="0.0.0.0",
        port=port,
        reload=os.getenv("UVICORN_RELOAD", "1") == "1",
    )