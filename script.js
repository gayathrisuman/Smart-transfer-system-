
const $ = (id) => document.getElementById(id);

const sections = document.querySelectorAll(".section");
const navButtons = document.querySelectorAll(".nav");
const form = $("knowledgeForm");
const searchInput = $("searchInput");
const formMessage = $("formMessage");
const fileInput = $("file");
const filePreview = $("filePreview");

const sectionTitles = {
  dashboard: "Dashboard",
  capture: "Capture Knowledge",
  library: "Knowledge Library"
};

let entries = [];

const MAX_FILE_SIZE = 100 * 1024 * 1024;

function getFileType(filename = "") {
  const extension = filename.split(".").pop().toLowerCase();

  if (["png", "jpg", "jpeg", "gif", "webp"].includes(extension)) {
    return "image";
  }

  if (["mp4", "webm", "mov"].includes(extension)) {
    return "video";
  }

  if (["mp3", "wav", "ogg"].includes(extension)) {
    return "audio";
  }

  if (extension === "pdf") return "pdf";
  if (extension === "txt") return "text";

  return "unknown";
}

// API helper: supports JSON and file uploads.
async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };

  // Do not set Content-Type for FormData.
  if (options.body && !(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(url, {
    ...options,
    headers
  });

  if (response.status === 401) {
    window.location.href = "/login";
    throw new Error("Please log in again.");
  }

  let result;

  try {
    result = await response.json();
  } catch {
    throw new Error("The server returned an invalid response.");
  }

  if (!response.ok) {
    throw new Error(result.error || "Something went wrong.");
  }

  return result;
}

function showSection(name) {
  sections.forEach(section => {
    section.classList.toggle("hidden", section.id !== name);
  });

  navButtons.forEach(button => {
    button.classList.toggle(
      "active",
      button.dataset.section === name
    );
  });

  if ($("pageTitle")) {
    $("pageTitle").textContent = sectionTitles[name] || "Dashboard";
  }

  if (name === "library") renderLibrary();

  window.scrollTo({ top: 0, behavior: "smooth" });
}

document.querySelectorAll("[data-section]").forEach(button => {
  button.addEventListener("click", () => {
    showSection(button.dataset.section);
  });
});

document.querySelectorAll("[data-go]").forEach(button => {
  button.addEventListener("click", () => {
    showSection(button.dataset.go);
  });
});

function element(tag, className, text) {
  const node = document.createElement(tag);

  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;

  return node;
}

// Preview the selected file before saving.
function previewFile() {
  if (!filePreview || !fileInput) return;

  filePreview.replaceChildren();

  const file = fileInput.files[0];

  if (!file) return;

  if (file.size > MAX_FILE_SIZE) {
    filePreview.append(
      element("p", "error-message", "File size must be below 100 MB.")
    );
    fileInput.value = "";
    return;
  }

  const type = getFileType(file.name);

  filePreview.append(
    element("p", "", `Selected: ${file.name}`),
    element("p", "card-meta", `Size: ${(file.size / (1024 * 1024)).toFixed(2)} MB`)
  );

  const localURL = URL.createObjectURL(file);
  let media;

  if (type === "image") {
    media = element("img", "");
    media.alt = "Selected image preview";
    media.src = localURL;
  } else if (type === "video") {
    media = element("video", "");
    media.src = localURL;
    media.controls = true;
    media.preload = "metadata";
  } else if (type === "audio") {
    media = element("audio", "");
    media.src = localURL;
    media.controls = true;
    media.preload = "metadata";
  } else {
    media = element(
      "p",
      "media-document",
      type === "pdf"
        ? "PDF document selected"
        : type === "text"
          ? "Text document selected"
          : "File selected"
    );
  }

  media.classList.add("file-preview-media");
  filePreview.append(media);
}

if (fileInput) {
  fileInput.addEventListener("change", previewFile);
}

function createMedia(item) {
  if (!item.media_url || !item.original_filename) return null;

  const wrapper = element("div", "knowledge-media");
  const filename = item.original_filename;
  const type = getFileType(filename);

  wrapper.append(
    element("p", "card-meta", `Attachment: ${filename}`)
  );

  let media;

  if (type === "image") {
    media = element("img", "media-image");
    media.src = item.media_url;
    media.alt = filename;
    media.loading = "lazy";
  } else if (type === "video") {
    media = element("video", "media-video");
    media.src = item.media_url;
    media.controls = true;
    media.preload = "metadata";
  } else if (type === "audio") {
    media = element("audio", "media-audio");
    media.src = item.media_url;
    media.controls = true;
    media.preload = "metadata";
  } else {
    const link = element(
      "a",
      "media-document",
      type === "pdf" ? `Open PDF: ${filename}` : `Open file: ${filename}`
    );

    link.href = item.media_url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";

    wrapper.append(link);
    return wrapper;
  }

  media.addEventListener("error", () => {
    media.replaceWith(
      element("p", "card-meta", "Unable to display this attachment.")
    );
  });

  wrapper.append(media);
  return wrapper;
}

// Create each knowledge card.
function createCard(item) {
  const card = element("article", "knowledge-card");
  const top = element("div", "card-top");

  top.append(
    element("span", "category-tag", item.category || "General"),
    element("span", "card-meta", item.department || "General")
  );

  card.append(top);
  card.append(element("h3", "", item.title || "Untitled"));
  card.append(element("p", "", item.description || ""));

  const attachment = createMedia(item);
  if (attachment) card.append(attachment);

  const date = item.created_at
    ? new Date(item.created_at).toLocaleString()
    : "Unknown";

  card.append(element("div", "card-meta", "Saved: " + date));

  // Card action buttons
  const actions = element("div", "card-actions");

  // View Details button
  const viewButton = element("a", "small-btn", "View Details");

  viewButton.href = `/knowledge/${encodeURIComponent(item.id)}`;
  viewButton.style.textDecoration = "none";
  viewButton.style.display = "inline-block";

  // Delete button
  const deleteButton = element("button", "small-btn delete-btn", "Delete");

  deleteButton.type = "button";

  deleteButton.addEventListener("click", async () => {
    if (!confirm("Are you sure you want to delete this entry?")) return;

    deleteButton.disabled = true;

    try {
      await api(`/api/knowledge/${encodeURIComponent(item.id)}`, {
        method: "DELETE"
      });

      await loadKnowledge();
    } catch (error) {
      alert(error.message);
      deleteButton.disabled = false;
    }
  });

  // Add both buttons to the card
  actions.append(viewButton, deleteButton);
  card.append(actions);

  return card;
}

function renderCards(container, items) {
  if (!container) return;

  container.replaceChildren();

  if (items.length === 0) {
    container.append(
      element(
        "div",
        "empty-state",
        "No knowledge entries found.\nCapture your first experience to get started!"
      )
    );
    return;
  }

  items.forEach(item => container.append(createCard(item)));
}

function updateStats() {
  if ($("totalCount")) {
    $("totalCount").textContent = entries.length;
  }

  const departments = new Set(
    entries.map(item => (item.department || "").toLowerCase())
  );

  const categories = new Set(
    entries.map(item => item.category || "General")
  );

  if ($("departmentCount")) {
    $("departmentCount").textContent = departments.size;
  }

  if ($("categoryCount")) {
    $("categoryCount").textContent = categories.size;
  }
}

function renderRecent() {
  renderCards($("recentList"), entries.slice(0, 4));
}

function renderLibrary() {
  if (!searchInput || !$("libraryList")) return;

  const query = searchInput.value.trim().toLowerCase();

  const filtered = entries.filter(item => {
    const content = [
      item.title,
      item.department,
      item.category,
      item.description,
      item.original_filename
    ].filter(Boolean).join(" ").toLowerCase();

    return content.includes(query);
  });

  renderCards($("libraryList"), filtered);

  const count = $("searchResultCount");

  if (count) {
    count.textContent = query
      ? `${filtered.length} matching knowledge entries`
      : `Showing all ${filtered.length} knowledge entries`;
  }
}

// Load knowledge entries from Flask.
async function loadKnowledge() {
  const result = await api("/api/knowledge");

  entries = Array.isArray(result)
    ? result
    : result.entries || [];

  entries.sort(
    (a, b) => new Date(b.created_at) - new Date(a.created_at)
  );

  updateStats();
  renderRecent();
  renderLibrary();
}

// Search knowledge entries.
if (searchInput) {
  searchInput.addEventListener("input", renderLibrary);
}

// Clear search.
const clearSearch = $("clearSearch");

if (clearSearch) {
  clearSearch.addEventListener("click", () => {
    if (!searchInput) return;

    searchInput.value = "";
    renderLibrary();
    searchInput.focus();
  });
}

// Search filter chips.
document.querySelectorAll(".search-chip").forEach(button => {
  button.addEventListener("click", () => {
    if (!searchInput) return;

    searchInput.value = button.dataset.search || "";
    renderLibrary();
  });
});

// Capture and save knowledge.
if (form) {
  form.addEventListener("submit", async event => {
    event.preventDefault();

    const title = $("title").value.trim();
    const department = $("department").value.trim();
    const category = $("category").value;
    const description = $("description").value.trim();
    const file = fileInput?.files[0];

    if (!title || !department || !category || !description) {
      formMessage.textContent = "Please fill in all required fields.";
      return;
    }

    if (file && file.size > MAX_FILE_SIZE) {
      formMessage.textContent = "File size must be below 100 MB.";
      return;
    }

    // FormData is required to send files to Flask.
    const payload = new FormData();
    payload.append("title", title);
    payload.append("department", department);
    payload.append("category", category);
    payload.append("description", description);

    if (file) {
      payload.append("file", file);
    }

    formMessage.textContent = "Saving knowledge...";

    const submitButton = form.querySelector('button[type="submit"]');

    if (submitButton) submitButton.disabled = true;

    try {
      const result = await api("/api/knowledge", {
        method: "POST",
        body: payload
      });

      form.reset();

      if (filePreview) filePreview.replaceChildren();

      formMessage.textContent = result.message || "Knowledge saved successfully.";

      await loadKnowledge();
      showSection("library");
    } catch (error) {
      formMessage.textContent = error.message;
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });
}

// Start application.
async function startApp() {
  try {
    await loadKnowledge();
  } catch (error) {
    if (formMessage) formMessage.textContent = error.message;
    console.error(error);
  }
}

startApp();

/* VOICE TO TEXT SEARCH */

const voiceSearchBtn = document.getElementById("voiceSearchBtn");
const voiceStatus = document.getElementById("voiceStatus");

// Reuse the existing searchInput declared at the top.
// Do not declare searchInput again.

if (voiceSearchBtn && voiceStatus && searchInput) {

  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;

  if (!SpeechRecognition) {
    voiceSearchBtn.disabled = true;
    voiceStatus.textContent =
      "Voice search is not supported. Please use Google Chrome.";
  } else {

    const recognition = new SpeechRecognition();

    recognition.lang = "en-IN";
    recognition.continuous = false;
    recognition.interimResults = false;

    voiceSearchBtn.addEventListener("click", () => {
      try {
        voiceStatus.textContent = "Listening... Speak now 🎤";
        recognition.start();
      } catch (error) {
        voiceStatus.textContent = "Microphone is already active.";
      }
    });

    recognition.onresult = (event) => {
      const spokenText = event.results[0][0].transcript;

      searchInput.value = spokenText;

      searchInput.dispatchEvent(
        new Event("input", { bubbles: true })
      );

      voiceStatus.textContent =
        "Voice converted to text successfully!";
    };

    recognition.onerror = (event) => {
      voiceStatus.textContent =
        "Voice recognition error: " + event.error;
    };

    recognition.onend = () => {
      if (voiceStatus.textContent.includes("Listening")) {
        voiceStatus.textContent = "Voice input stopped.";
      }
    };
  }
}
