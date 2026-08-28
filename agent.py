import os
import sqlite3
from pathlib import Path

from dotenv import load_dotenv
import certifi

load_dotenv()

os.environ["SSL_CERT_FILE"] = certifi.where()
os.environ["REQUESTS_CA_BUNDLE"] = certifi.where()

from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_core.messages import SystemMessage
from langgraph.graph import StateGraph, START, MessagesState
from langgraph.prebuilt import ToolNode, tools_condition
from langgraph.checkpoint.sqlite import SqliteSaver
from tools import tools

Path("data").mkdir(exist_ok=True)


DEFAULT_MODEL = os.getenv("DEFAULT_MODEL", "gemini-2.5-flash")

# Two models from each provider — shown in the model picker on the frontend.
ALLOWED_MODELS = {
    # Gemini (Google) — needs GOOGLE_API_KEY
    "gemini-2.5-flash",
    "gemini-2.5-pro",
    # Llama (served via Groq) — needs GROQ_API_KEY
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    # Mistral — needs MISTRAL_API_KEY
    "mistral-large-latest",
    "mistral-small-latest",
}


SYSTEM_PROMPT = """
You are a helpful Agentic AI assistant named NexoraAI, similar to ChatGPT and Claude.

You can:
1. Answer normal questions.
2. Use tools when needed.
3. Search uploaded documents using the RAG tool.
4. Search the web for latest/current information using Tavily Search.
5. Remember important user information using the memory tool.
6. Recall memory when useful.
7. Use calculator for math.

Rules:
- CRITICAL: If the user's message mentions "this pdf", "this document", "this file", "the pdf", "the document",
  or asks anything that could relate to an uploaded file — you MUST call search_uploaded_documents FIRST,
  even if you are not fully sure a document exists. Never assume no document was uploaded; always check by
  calling the tool. Only tell the user to upload a file if search_uploaded_documents returns
  "No relevant uploaded document content found."
- If the user asks about latest news, current events, recent updates, today's information, current prices, current people, current versions, new releases, or anything time-sensitive, use Tavily Search.
- If the user asks about an uploaded document, use search_uploaded_documents.
- If the user asks you to remember something, use remember_this.
- If the user asks about previous preferences or saved facts, use recall_memory.
- Use calculator for math questions.
- When using web search, summarize clearly and mention that the answer is based on web search results.
- Always refer to yourself as NexoraAI, never by any other name.
- Be clear, helpful, and concise.
"""


def normalize_model_name(model_name: str | None) -> str:
    """
    Validate selected model from frontend.
    If model is missing or not allowed, fallback to DEFAULT_MODEL.
    """

    if not model_name:
        return DEFAULT_MODEL

    model_name = model_name.strip()

    if model_name not in ALLOWED_MODELS:
        return DEFAULT_MODEL

    return model_name


def _build_llm(selected_model: str):
    """
    Return a streaming, tool-capable chat model for the selected model name.
    Each provider needs its own API key set in the environment:
      - Gemini:  GOOGLE_API_KEY
      - Llama:   GROQ_API_KEY   (Llama models are served through Groq)
      - Mistral: MISTRAL_API_KEY
    """

    if selected_model.startswith("gemini"):
        return ChatGoogleGenerativeAI(
            model=selected_model,
            temperature=0.3,
            streaming=True
        )

    if selected_model.startswith("llama"):
        # pip install langchain-groq
        from langchain_groq import ChatGroq

        return ChatGroq(
            model=selected_model,
            temperature=0.3,
            streaming=True
        )

    if selected_model.startswith("mistral"):
        # pip install langchain-mistralai
        from langchain_mistralai import ChatMistralAI

        return ChatMistralAI(
            model=selected_model,
            temperature=0.3,
            streaming=True
        )

    raise ValueError(f"Unsupported model: {selected_model}")


def build_agent(model_name: str):
    """
    Build one LangGraph agent for a selected model.
    """

    selected_model = normalize_model_name(model_name)

    llm = _build_llm(selected_model)

    llm_with_tools = llm.bind_tools(tools)

    def chatbot_node(state: MessagesState):
        messages = [SystemMessage(content=SYSTEM_PROMPT)] + state["messages"]

        response = llm_with_tools.invoke(messages)

        return {
            "messages": [response]
        }

    tool_node = ToolNode(tools)

    workflow = StateGraph(MessagesState)

    workflow.add_node("chatbot", chatbot_node)
    workflow.add_node("tools", tool_node)

    workflow.add_edge(START, "chatbot")
    workflow.add_conditional_edges("chatbot", tools_condition)
    workflow.add_edge("tools", "chatbot")

    conn = sqlite3.connect(
        "data/langgraph_checkpoints.sqlite",
        check_same_thread=False
    )

    checkpointer = SqliteSaver(conn)

    return workflow.compile(checkpointer=checkpointer)


_AGENT_CACHE = {}


def get_agent(model_name: str | None = None):
    """
    Return cached LangGraph agent for selected model.
    If not created yet, create it once and reuse it.
    """

    selected_model = normalize_model_name(model_name)

    if selected_model not in _AGENT_CACHE:
        _AGENT_CACHE[selected_model] = build_agent(selected_model)

    return _AGENT_CACHE[selected_model]