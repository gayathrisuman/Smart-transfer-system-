
from flask import (
    Flask, render_template, request, redirect,
    url_for, session, jsonify, send_from_directory, abort
)
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.utils import secure_filename
from functools import wraps
from pathlib import Path
from threading import RLock
from datetime import datetime, timezone
import json
import uuid
import os
import base64
from google import genai
from PIL import Image
from io import BytesIO

app = Flask(__name__)

app.secret_key = os.environ.get(
    "FLASK_SECRET_KEY",
    "change-this-secret-key-for-local-testing"
)

app.config["MAX_CONTENT_LENGTH"] = 100 * 1024 * 1024

BASE_DIR = Path(__file__).resolve().parent
DATA_FILE = BASE_DIR / "knowledge.json"
UPLOAD_FOLDER = BASE_DIR / "uploads"
UPLOAD_FOLDER.mkdir(exist_ok=True)

app.config["UPLOAD_FOLDER"] = str(UPLOAD_FOLDER)

ALLOWED_EXTENSIONS = {
    "png", "jpg", "jpeg", "gif", "webp",
    "mp4", "webm", "mov",
    "mp3", "wav", "ogg",
    "pdf", "txt"
}

data_lock = RLock()


# -------------------- JSON DATABASE --------------------

def read_data():
    with data_lock:
        if not DATA_FILE.exists():
            return {"users": [], "knowledge": []}

        try:
            with DATA_FILE.open("r", encoding="utf-8") as file:
                data = json.load(file)
        except (json.JSONDecodeError, OSError):
            raise RuntimeError("Please check knowledge.json.")

        data.setdefault("users", [])
        data.setdefault("knowledge", [])
        return data


def write_data(data):
    with data_lock:
        temp_file = DATA_FILE.with_suffix(".tmp")
        with temp_file.open("w", encoding="utf-8") as file:
            json.dump(data, file, indent=2, ensure_ascii=False)
        temp_file.replace(DATA_FILE)


# -------------------- LOGIN PROTECTION --------------------

def login_required(function):
    @wraps(function)
    def wrapper(*args, **kwargs):
        if "user_email" not in session:
            if request.path.startswith("/api/"):
                return jsonify({"error": "Please log in first."}), 401
            return redirect(url_for("login"))
        return function(*args, **kwargs)
    return wrapper


# -------------------- FILE FUNCTIONS --------------------

def allowed_file(filename):
    return (
        "." in filename
        and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXTENSIONS
    )


def attach_media_url(entry):
    result = dict(entry)
    result["media_url"] = (
        url_for("view_media", entry_id=entry["id"])
        if entry.get("stored_filename")
        else None
    )
    return result


# -------------------- HOME --------------------

@app.route("/")
def home():
    if "user_email" in session:
        return redirect(url_for("dashboard"))
    return redirect(url_for("login"))


# -------------------- REGISTER --------------------

@app.route("/register", methods=["GET", "POST"])
def register():
    if "user_email" in session:
        return redirect(url_for("dashboard"))

    error = None

    if request.method == "POST":
        name = request.form.get("name", "").strip()
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")

        if not name or not email or not password:
            error = "Please fill in every field."

        elif len(password) < 8:
            error = "Password must contain at least 8 characters."

        elif len(name) > 100 or len(email) > 254:
            error = "Name or email is too long."

        else:
            data = read_data()

            if any(user["email"] == email for user in data["users"]):
                error = "Email already registered. Please log in."

            else:
                data["users"].append({
                    "id": str(uuid.uuid4()),
                    "name": name,
                    "email": email,
                    "password_hash": generate_password_hash(password)
                })

                write_data(data)
                session.clear()
                session["user_email"] = email

                return redirect(url_for("dashboard"))

    return render_template("register.html", error=error)


# -------------------- LOGIN --------------------

@app.route("/login", methods=["GET", "POST"])
def login():
    if "user_email" in session:
        return redirect(url_for("dashboard"))

    error = None

    if request.method == "POST":
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")

        data = read_data()

        user = next(
            (u for u in data["users"] if u["email"] == email),
            None
        )

        if user and check_password_hash(user["password_hash"], password):
            session.clear()
            session["user_email"] = user["email"]
            return redirect(url_for("dashboard"))

        error = "Incorrect email or password."

    return render_template("login.html", error=error)


# -------------------- LOGOUT --------------------

@app.route("/logout", methods=["POST"])
@login_required
def logout():
    session.clear()
    return redirect(url_for("login"))


# -------------------- DASHBOARD --------------------

@app.route("/dashboard")
@login_required
def dashboard():
    data = read_data()

    user = next(
        (u for u in data["users"]
         if u["email"] == session["user_email"]),
        None
    )

    if user is None:
        session.clear()
        return redirect(url_for("login"))

    return render_template("index.html", user_name=user["name"])


# -------------------- GET KNOWLEDGE --------------------

@app.route("/api/knowledge", methods=["GET"])
@login_required
def get_knowledge():
    data = read_data()
    email = session["user_email"]

    entries = [
        attach_media_url(item)
        for item in data["knowledge"]
        if item["user_email"] == email
    ]

    entries.sort(
        key=lambda item: item["created_at"],
        reverse=True
    )

    return jsonify(entries)


# -------------------- ADD KNOWLEDGE --------------------

@app.route("/api/knowledge", methods=["POST"])
@login_required
def add_knowledge():

    is_upload = request.files.get("file") is not None

    if is_upload:
        body = request.form
        uploaded_file = request.files.get("file")
    else:
        body = request.get_json(silent=True) or {}
        uploaded_file = None

    title = str(body.get("title", "")).strip()
    department = str(body.get("department", "")).strip()
    category = str(body.get("category", "")).strip()
    description = str(body.get("description", "")).strip()

    if not title or not department or not category or not description:
        return jsonify({"error": "Please fill in all fields."}), 400

    if any(len(value) > limit for value, limit in [
        (title, 150),
        (department, 100),
        (category, 80),
        (description, 10000)
    ]):
        return jsonify({"error": "One or more fields are too long."}), 400

    stored_filename = None
    original_filename = None

    if uploaded_file and uploaded_file.filename:
        original_filename = secure_filename(uploaded_file.filename)

        if not original_filename or not allowed_file(original_filename):
            return jsonify({
                "error": "Unsupported file type. Upload an image, video, audio, PDF or TXT file."
            }), 400

        extension = original_filename.rsplit(".", 1)[1].lower()
        stored_filename = f"{uuid.uuid4().hex}.{extension}"

    entry = {
        "id": str(uuid.uuid4()),
        "user_email": session["user_email"],
        "title": title,
        "department": department,
        "category": category,
        "description": description,
        "original_filename": original_filename,
        "stored_filename": stored_filename,
        "created_at": datetime.now(timezone.utc).isoformat()
    }

    if uploaded_file and stored_filename:
        uploaded_file.save(UPLOAD_FOLDER / stored_filename)

    try:
        data = read_data()
        data["knowledge"].append(entry)
        write_data(data)

    except Exception:
        if stored_filename:
            (UPLOAD_FOLDER / stored_filename).unlink(missing_ok=True)
        raise

    return jsonify({
        "message": "Knowledge saved successfully!",
        "entry": attach_media_url(entry)
    }), 201


# -------------------- KNOWLEDGE DETAILS --------------------

@app.route("/knowledge/<entry_id>")
@login_required
def knowledge_detail(entry_id):
    data = read_data()
    email = session["user_email"]

    entry = next(
        (
            item for item in data["knowledge"]
            if item["id"] == entry_id
            and item["user_email"] == email
        ),
        None
    )

    if entry is None:
        abort(404)

    entry = attach_media_url(entry)

    return render_template(
        "knowledge_detail.html",
        entry=entry
    )


# -------------------- VIEW UPLOADED MEDIA --------------------

@app.route("/media/<entry_id>")
@login_required
def view_media(entry_id):
    data = read_data()

    entry = next(
        (
            item for item in data["knowledge"]
            if item["id"] == entry_id
            and item["user_email"] == session["user_email"]
        ),
        None
    )

    if not entry or not entry.get("stored_filename"):
        abort(404)

    return send_from_directory(
        app.config["UPLOAD_FOLDER"],
        entry["stored_filename"],
        as_attachment=False
    )


# -------------------- DELETE KNOWLEDGE --------------------

@app.route("/api/knowledge/<entry_id>", methods=["DELETE"])
@login_required
def delete_knowledge(entry_id):
    data = read_data()
    email = session["user_email"]

    entry = next(
        (
            item for item in data["knowledge"]
            if item["id"] == entry_id
            and item["user_email"] == email
        ),
        None
    )

    if entry is None:
        return jsonify({"error": "Knowledge entry not found."}), 404

    data["knowledge"].remove(entry)
    write_data(data)

    if entry.get("stored_filename"):
        (UPLOAD_FOLDER / entry["stored_filename"]).unlink(missing_ok=True)

    return jsonify({"message": "Knowledge deleted successfully."})


# -------------------- FILE SIZE ERROR --------------------

@app.errorhandler(413)
def file_too_large(error):
    return jsonify({
        "error": "File is too large. Maximum upload size is 100 MB."
    }), 413


# -------------------- AI IMAGE ANALYSIS --------------------


@app.route("/api/analyze-image", methods=["POST"])
@login_required
def analyze_image():
    try:
        image = request.files.get("image")

        if not image or not image.filename:
            return jsonify({"error": "Please select an image."}), 400

        extension = image.filename.rsplit(".", 1)[-1].lower()

        mime_types = {
            "jpg": "image/jpeg",
            "jpeg": "image/jpeg",
            "png": "image/png",
            "webp": "image/webp"
        }

        if extension not in mime_types:
            return jsonify({
                "error": "Only JPG, JPEG, PNG and WEBP images are supported."
            }), 400

        image_bytes = image.read()

        if not image_bytes:
            return jsonify({"error": "Selected image is empty."}), 400

        if len(image_bytes) > 10 * 1024 * 1024:
            return jsonify({"error": "Image must be below 10 MB."}), 400

        api_key = os.environ.get("GEMINI_API_KEY")

        if not api_key:
            return jsonify({
                "error": "Gemini API key is missing. Set GEMINI_API_KEY and restart Flask."
            }), 500

        client = genai.Client(api_key=api_key)

        image_data = Image.open(BytesIO(image_bytes))

        prompt = """
        Analyze this image for an employee knowledge transfer system.

        Explain:
        1. What object or machine is visible?
        2. What issue or abnormal condition is visible?
        3. What are the possible causes?
        4. What safe initial checks can an employee perform?
        5. What precautions should be followed?

        If the issue cannot be confirmed from the image,
        clearly say so. Do not invent technical details.
        """

        response = client.models.generate_content(
            model="gemini-2.5-flash-lite",
            contents=[prompt, image_data]
        )

        return jsonify({
            "success": True,
            "analysis": response.text
        })

    except Exception as e:
        app.logger.exception("Gemini image analysis error")
        return jsonify({"error": str(e)}), 500

# -------------------- RUN APPLICATION --------------------

if __name__ == "__main__":
    app.run(debug=True)
