# NexoraAI

NexoraAI is a full-stack **agentic AI chatbot** built with **Python, FastAPI, LangGraph, LangChain, Google Gemini, Groq (Llama), Mistral, Tavily, ChromaDB, and SQLite**.

It supports real-time streaming chat across multiple LLM providers, user authentication, document uploads, retrieval-augmented generation (RAG), web search, conversation memory, pinned/shareable chats, and a ChatGPT/Claude-style web UI.

---

## Features

* Multi-provider chat — switch between **Gemini**, **Llama** (via Groq), and **Mistral** models mid-conversation
* Stream responses in real time over Server-Sent Events (SSE)
* User accounts — signup/login with hashed passwords and JWT session cookies
* Per-user conversation history, pinned chats, and read-only public share links
* Upload documents such as PDF, DOCX, TXT, MD, PY, and CSV
* Use uploaded files as context through RAG (ChromaDB + Gemini embeddings)
* Search the web with Tavily for current information
* Long-term memory — the agent can remember and recall facts across a conversation
* Built-in calculator tool
* Voice input (speech-to-text) and voice output (read-aloud) in the browser
* Light/dark theme toggle
* Simple FastAPI + Jinja2 web interface, no build step required
* Docker-ready deployment

---

## Project Overview

This project combines:

* **FastAPI** for the backend server, auth, and streaming API endpoints
* **Jinja2** for rendering the frontend UI (chat, login, signup, share pages)
* **LangGraph** for agent orchestration (chatbot ↔ tools loop with checkpointing)
* **LangChain** for tools, messages, and the RAG workflow
* **Google Gemini** (`langchain-google-genai`), **Groq/Llama** (`langchain-groq`), and **Mistral** (`langchain-mistralai`) as LLM providers
* **Tavily** for web search
* **ChromaDB** for vector search over uploaded documents
* **SQLite** (via SQLAlchemy) for users, conversations, messages, and memory
* **bcrypt + python-jose** for password hashing and JWT session cookies
* **Docker** for containerized deployment

---

## Prerequisites

Make sure you have the following installed:

* Python 3.11
* pip or conda
* Git
* Google API key (Gemini)
* Groq API key (Llama models)
* Mistral API key (Mistral models)
* Tavily API key (web search)

Optional for deployment:

* Docker
* A hosting provider of your choice (Render, Railway, etc.)

---

## Getting Started

### 1. Clone the repository

```bash
git clone https://github.com/<your-username>/NexoraAI.git
```

### 2. Navigate to the project directory

```bash
cd NexoraAI
```

### 3. Create a virtual environment

Using conda:

```bash
conda create -n nexoraai python=3.11 -y
```

### 4. Activate the virtual environment

```bash
conda activate nexoraai
```

### 5. Install dependencies

```bash
pip install -r requirements.txt
```

If `requirements.txt` doesn't already include them, also install the extra model providers:

```bash
pip install langchain-groq langchain-mistralai
```

---

## Environment Variables

Create a `.env` file in the project root directory.

```env
GOOGLE_API_KEY=your_google_api_key
GROQ_API_KEY=your_groq_api_key
MISTRAL_API_KEY=your_mistral_api_key
TAVILY_API_KEY=your_tavily_api_key

DEFAULT_MODEL=gemini-2.5-flash

SESSION_SECRET_KEY=change-me-to-a-long-random-string
```

`SESSION_SECRET_KEY` signs the login session cookie — always set a strong, unique value in production.

---

## Run Locally

Start the FastAPI app:

```bash
python app.py
```

The app will be available at:

```text
http://127.0.0.1:8080
```

Sign up for an account, then start chatting — pick a model from the composer, attach a document, or ask something that needs a web search.

---

## Project Structure

```text
NexoraAI/
│
├── app.py                  # FastAPI app, auth routes, and streaming chat endpoint
├── agent.py                # LangGraph agent setup and per-provider model selection
├── auth.py                 # Password hashing and JWT session cookie helpers
├── database.py              # Users, conversations, messages, and memory (SQLAlchemy)
├── rag.py                  # Document ingestion and RAG retrieval (ChromaDB)
├── tools.py                # Agent tools: calculator, RAG search, memory, web search
├── requirements.txt        # Python dependencies
├── Dockerfile               # Docker image configuration
├── .dockerignore
├── .env                     # Local environment variables (not committed)
│
├── templates/
│   ├── index.html           # Main chat UI
│   ├── login.html           # Login page
│   ├── signup.html          # Signup page
│   └── share.html            # Public read-only shared chat view
│
├── static/
│   ├── style.css             # Theme tokens + all UI styling
│   ├── app.js                 # Chat UI logic (streaming, uploads, sidebar, etc.)
│   └── auth.js                 # Login/signup form logic
│
├── uploads/                  # Uploaded documents
├── data/                      # SQLite database (chatbot_memory.db) + LangGraph checkpoints
└── chroma_db/                  # ChromaDB vector database storage
```

---

## Supported Models

| Provider | Models                                   | Env variable needed |
|----------|-------------------------------------------|----------------------|
| Gemini   | `gemini-2.5-flash`, `gemini-2.5-pro`       | `GOOGLE_API_KEY`     |
| Llama    | `llama-3.3-70b-versatile`, `llama-3.1-8b-instant` (via Groq) | `GROQ_API_KEY` |
| Mistral  | `mistral-large-latest`, `mistral-small-latest` | `MISTRAL_API_KEY` |

The model picker in the composer lets you switch providers per message — the selected model is streamed back and shown on each assistant reply.

---

## Docker Deployment

### 1. Build the Docker image

```bash
docker build -t nexoraai .
```

### 2. Run the Docker container

```bash
docker run -d \
  --name nexoraai \
  --restart always \
  -p 8080:8080 \
  --env-file .env \
  nexoraai
```

The app will be available at:

```text
http://localhost:8080
```

---

## Deploy on Render

This project includes a `render.yaml` Blueprint for Docker deployment on [Render](https://render.com).

1. Push the repo to GitHub.
2. In the Render dashboard: **New** → **Blueprint** → connect this repository.
3. Set these environment variables when prompted:

```text
GOOGLE_API_KEY
GROQ_API_KEY
MISTRAL_API_KEY
TAVILY_API_KEY
DEFAULT_MODEL=gemini-2.5-flash
```

`SESSION_SECRET_KEY` is generated automatically by the Blueprint.

Alternatively: **New** → **Web Service** → connect the repo → choose **Docker** → add the same env vars.

---

## Usage

After running locally or deploying:

1. Open the app in your browser and create an account.
2. Pick a model (Gemini, Llama, or Mistral) from the composer.
3. Start chatting with the AI assistant.
4. Upload documents to use them as context via RAG.
5. Ask current-information questions to trigger a web search.
6. Pin important chats, or generate a read-only share link to send to others.
7. Continue any conversation later — full history is saved per user.

---

## Example Questions

```text
Summarize the uploaded PDF.
```

```text
Search the web for the latest AI agent news.
```

```text
Based on my uploaded document, what are the key points?
```

```text
Remember that my favorite programming language is Python.
```

```text
Calculate 125 * 48 / 6.
```

---

## Notes

* Do not commit your `.env` file to GitHub.
* Keep API keys out of source control — use environment variables or a secrets manager in production.
* For production, avoid using `reload=True` in Uvicorn.
* Make sure port `8080` is open on whatever host you deploy to.
* Rotate any API keys that were accidentally exposed publicly.
* Conversation history, memory, and uploaded-document embeddings are all scoped per user/thread and are cleaned up when a chat is deleted.

---

## Contributing

Contributions are welcome.

To contribute:

1. Fork the repository.
2. Create a new branch.
3. Make your changes.
4. Submit a pull request.

---

## License

This project is open source. Please check the repository license for usage terms.