const STORAGE_KEY = "votebureau_state_v1";
const MAX_LOCALSTORAGE_BYTES = 5 * 1024 * 1024;
const PHOTO_MAX_SIZE = 300;
const PHOTO_QUALITY = 0.7;

let currentAdminLoggedIn = false;
let currentVoterToken = null;
let activeViewId = "homeView";

function createUUID() {
  if (crypto && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "id_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
}

async function hashPassword(plainText) {
  const encoder = new TextEncoder();
  const data = encoder.encode(String(plainText));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function getDefaultState() {
  return {
    bureau: null,
    status: "DRAFT",
    durationMinutes: 60,
    endsAt: null,
    posts: [],
    candidates: [],
    turnout: [], // Émargement séparé
    ballots: []  // Bulletins anonymes séparés
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return getDefaultState();
    const parsed = JSON.parse(raw);
    return {
      ...getDefaultState(),
      ...parsed,
      posts: Array.isArray(parsed.posts) ? parsed.posts : [],
      candidates: Array.isArray(parsed.candidates) ? parsed.candidates : [],
      turnout: Array.isArray(parsed.turnout) ? parsed.turnout : [],
      ballots: Array.isArray(parsed.ballots) ? parsed.ballots : []
    };
  } catch {
    return getDefaultState();
  }
}

function saveState(nextState) {
  checkPollExpiration(nextState);
  const serialized = JSON.stringify(nextState);
  const byteSize = new Blob([serialized]).size;

  if (byteSize > MAX_LOCALSTORAGE_BYTES) {
    throw new Error("Limite de stockage navigateur (5 Mo) atteinte.");
  }

  localStorage.setItem(STORAGE_KEY, serialized);
  updateStorageMeter(byteSize);
}

function checkPollExpiration(state) {
  if (state.status === "OPEN" && state.endsAt && Date.now() >= state.endsAt) {
    state.status = "CLOSED";
  }
}

function updateStorageMeter(bytes) {
  const meter = document.getElementById("storageMeter");
  if (!meter) return;
  const kb = (bytes / 1024).toFixed(1);
  meter.textContent = `Stockage : ${kb} Ko / 5120 Ko`;
}

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toast.classList.add("hidden");
  }, 3200);
}

function switchView(viewId) {
  const state = loadState();
  if (viewId === "loginView" && state.bureau && currentAdminLoggedIn) {
    viewId = "dashboardView";
  }
  activeViewId = viewId;

  document.querySelectorAll("#homeView, .panel-view").forEach((el) => {
    el.classList.add("hidden");
  });
  const target = document.getElementById(viewId);
  if (target) target.classList.remove("hidden");
  renderAll();
}

function hasVotesForPost(state, postId) {
  return state.ballots.some((b) => b.postId === postId);
}

function hasVotesForCandidate(state, candidateId) {
  return state.ballots.some((b) => b.candidateId === candidateId);
}

function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      resolve("");
      return;
    }
    if (!file.type.startsWith("image/")) {
      reject(new Error("Le fichier sélectionné n'est pas une image."));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Lecture de l'image impossible."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Image corrompue."));
      img.onload = () => {
        const scale = Math.min(1, PHOTO_MAX_SIZE / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);

        resolve(canvas.toDataURL("image/jpeg", PHOTO_QUALITY));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function renderAll() {
  const state = loadState();
  checkPollExpiration(state);
  const serialized = JSON.stringify(state);
  localStorage.setItem(STORAGE_KEY, serialized);
  updateStorageMeter(new Blob([serialized]).size);

  const badge = document.getElementById("statusBadge");
  if (badge) {
    badge.className = "status-pill";
    if (state.status === "OPEN") {
      badge.classList.add("open");
      badge.textContent = "SCRUTIN OUVERT";
    } else if (state.status === "CLOSED") {
      badge.classList.add("closed");
      badge.textContent = "CLÔTURÉ";
    } else {
      badge.classList.add("draft");
      badge.textContent = "BROUILLON";
    }
  }

  if (activeViewId === "dashboardView" && state.bureau && currentAdminLoggedIn) {
    renderAdminDashboard(state);
  }
  if (activeViewId === "votingBoothView" && currentVoterToken) {
    renderVotingBooth(state);
  }
}

function renderAdminDashboard(state) {
  document.getElementById("dashOrgTitle").textContent = state.bureau.orgName;
  document.getElementById("dashVoterCode").textContent = state.bureau.voterCode;
  document.getElementById("dashEndsAt").textContent = state.endsAt
    ? new Date(state.endsAt).toLocaleString("fr-FR")
    : "Non défini";

  document.getElementById("btnOpenPoll").disabled = state.status === "OPEN";
  document.getElementById("btnClosePoll").disabled = state.status !== "OPEN";

  const isLocked = state.status !== "DRAFT";
  const postsList = document.getElementById("postsList");
  postsList.innerHTML = "";

  if (state.posts.length === 0) {
    postsList.innerHTML = `<p class="section-subtitle">Aucun poste configuré.</p>`;
  } else {
    state.posts.forEach((post) => {
      const canDelete = !isLocked && !hasVotesForPost(state, post.id);

      const row = document.createElement("div");
      row.className = "item-row";

      const titleSpan = document.createElement("strong");
      titleSpan.textContent = post.title;

      const actionsDiv = document.createElement("div");
      actionsDiv.className = "btn-row";

      const renameBtn = document.createElement("button");
      renameBtn.type = "button";
      renameBtn.className = "btn btn-outline btn-sm";
      renameBtn.textContent = "Renommer";
      renameBtn.addEventListener("click", () => {
        const updatedTitle = prompt("Nouveau nom du poste :", post.title);
        if (!updatedTitle || !updatedTitle.trim()) return;
        const s = loadState();
        const target = s.posts.find((p) => p.id === post.id);
        if (target) {
          target.title = updatedTitle.trim();
          saveState(s);
          showToast("Poste renommé.");
          renderAll();
        }
      });

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "btn btn-danger-outline btn-sm";
      deleteBtn.textContent = "Supprimer";
      deleteBtn.disabled = !canDelete;
      deleteBtn.addEventListener("click", () => {
        const s = loadState();
        if (s.status !== "DRAFT" || hasVotesForPost(s, post.id)) return;
        s.posts = s.posts.filter((p) => p.id !== post.id);
        s.candidates = s.candidates.filter((c) => c.postId !== post.id);
        saveState(s);
        showToast("Poste supprimé.");
        renderAll();
      });

      actionsDiv.append(renameBtn, deleteBtn);
      row.append(titleSpan, actionsDiv);
      postsList.appendChild(row);
    });
  }

  const postSelect = document.getElementById("candidatePostSelect");
  postSelect.innerHTML = "";
  state.posts.forEach((post) => {
    const opt = document.createElement("option");
    opt.value = post.id;
    opt.textContent = post.title;
    postSelect.appendChild(opt);
  });

  const candidatesList = document.getElementById("candidatesList");
  candidatesList.innerHTML = "";
  if (state.candidates.length === 0) {
    candidatesList.innerHTML = `<p class="section-subtitle">Aucune candidature enregistrée.</p>`;
  } else {
    state.candidates.forEach((cand) => {
      const post = state.posts.find((p) => p.id === cand.postId);
      const candLocked = state.status !== "DRAFT" || hasVotesForCandidate(state, cand.id);

      const row = document.createElement("div");
      row.className = "item-row";

      const info = document.createElement("div");
      info.className = "candidate-info";

      if (cand.photoDataUrl) {
        const img = document.createElement("img");
        img.className = "avatar";
        img.src = cand.photoDataUrl;
        img.alt = `${cand.firstName} ${cand.lastName}`;
        info.appendChild(img);
      }

      const textWrap = document.createElement("div");
      textWrap.innerHTML = `<strong>${cand.firstName} ${cand.lastName}</strong> · ${post ? post.title : "Poste supprimé"}<div style="font-size:0.82rem;color:#6c7570;">Statut : ${cand.status}</div>`;
      info.appendChild(textWrap);

      const controls = document.createElement("div");
      controls.className = "btn-row";

      const approveBtn = document.createElement("button");
      approveBtn.type = "button";
      approveBtn.className = "btn btn-primary btn-sm";
      approveBtn.textContent = "Accepter";
      approveBtn.disabled = candLocked;
      approveBtn.addEventListener("click", () => {
        const s = loadState();
        const item = s.candidates.find((c) => c.id === cand.id);
        if (item && s.status === "DRAFT") {
          item.status = "APPROVED";
          saveState(s);
          renderAll();
        }
      });

      const rejectBtn = document.createElement("button");
      rejectBtn.type = "button";
      rejectBtn.className = "btn btn-outline btn-sm";
      rejectBtn.textContent = "Refuser";
      rejectBtn.disabled = candLocked;
      rejectBtn.addEventListener("click", () => {
        const s = loadState();
        const item = s.candidates.find((c) => c.id === cand.id);
        if (item && s.status === "DRAFT") {
          item.status = "REJECTED";
          saveState(s);
          renderAll();
        }
      });

      const delCandBtn = document.createElement("button");
      delCandBtn.type = "button";
      delCandBtn.className = "btn btn-danger-outline btn-sm";
      delCandBtn.textContent = "Retirer";
      delCandBtn.disabled = candLocked;
      delCandBtn.addEventListener("click", () => {
        const s = loadState();
        if (s.status !== "DRAFT" || hasVotesForCandidate(s, cand.id)) return;
        s.candidates = s.candidates.filter((c) => c.id !== cand.id);
        saveState(s);
        renderAll();
      });

      controls.append(approveBtn, rejectBtn, delCandBtn);
      row.append(info, controls);
      candidatesList.appendChild(row);
    });
  }

  renderResults(state);
}

function renderResults(state) {
  const container = document.getElementById("resultsContainer");
  container.innerHTML = "";

  state.posts.forEach((post) => {
    const postBallots = state.ballots.filter((b) => b.postId === post.id);
    const totalVotes = postBallots.length;
    const approvedCandidates = state.candidates.filter(
      (c) => c.postId === post.id && c.status === "APPROVED"
    );

    const block = document.createElement("div");
    block.className = "post-block";

    const header = document.createElement("h4");
    header.textContent = `${post.title} — ${totalVotes} voix`;
    block.appendChild(header);

    if (approvedCandidates.length === 0) {
      const empty = document.createElement("p");
      empty.className = "section-subtitle";
      empty.style.margin = "0";
      empty.textContent = "Aucun candidat accepté pour ce poste.";
      block.appendChild(empty);
    } else {
      approvedCandidates.forEach((cand) => {
        const count = postBallots.filter((b) => b.candidateId === cand.id).length;
        const pct = totalVotes > 0 ? ((count / totalVotes) * 100).toFixed(1) : "0.0";

        const row = document.createElement("div");
        row.style.marginBottom = "10px";

        const labelRow = document.createElement("div");
        labelRow.style.display = "flex";
        labelRow.style.justifyContent = "space-between";
        labelRow.innerHTML = `<span>${cand.firstName} ${cand.lastName}</span><strong>${count} voix (${pct}%)</strong>`;

        const track = document.createElement("div");
        track.className = "bar-track";
        const fill = document.createElement("div");
        fill.className = "bar-fill";
        fill.style.width = `${pct}%`;
        track.appendChild(fill);

        row.append(labelRow, track);
        block.appendChild(row);
      });
    }

    container.appendChild(block);
  });
}

function renderVotingBooth(state) {
  const form = document.getElementById("ballotForm");
  form.innerHTML = "";

  if (!state.bureau || state.status !== "OPEN") {
    form.innerHTML = `<p class="section-subtitle">Le scrutin n'est pas ouvert.</p>`;
    return;
  }

  document.getElementById("boothTitle").textContent = state.bureau.orgName;

  state.posts.forEach((post) => {
    const approved = state.candidates.filter(
      (c) => c.postId === post.id && c.status === "APPROVED"
    );

    const section = document.createElement("div");
    section.className = "post-block";

    const title = document.createElement("h4");
    title.textContent = post.title;
    section.appendChild(title);

    if (approved.length === 0) {
      const p = document.createElement("p");
      p.className = "section-subtitle";
      p.style.margin = "0";
      p.textContent = "Aucun candidat disponible.";
      section.appendChild(p);
    } else {
      approved.forEach((cand) => {
        const label = document.createElement("label");
        label.className = "choice-label";

        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = `post_${post.id}`;
        radio.value = cand.id;
        radio.required = true;

        if (cand.photoDataUrl) {
          const img = document.createElement("img");
          img.className = "avatar";
          img.src = cand.photoDataUrl;
          img.alt = "";
          label.appendChild(img);
        }

        const span = document.createElement("span");
        span.textContent = `${cand.firstName} ${cand.lastName}`;

        label.append(radio, span);
        section.appendChild(label);
      });
    }

    form.appendChild(section);
  });

  if (state.posts.length > 0) {
    const submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.className = "btn btn-primary";
    submitBtn.textContent = "Valider mon vote";
    form.appendChild(submitBtn);
  }
}

document.querySelectorAll("[data-open-view]").forEach((btn) => {
  btn.addEventListener("click", () => {
    switchView(btn.dataset.openView);
  });
});

document.getElementById("createBureauForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const orgName = document.getElementById("orgNameInput").value.trim();
  const voterCode = document.getElementById("voterCodeInput").value.trim();
  const adminLogin = document.getElementById("adminLoginInput").value.trim();
  const adminPass = document.getElementById("adminPassInput").value;

  const state = getDefaultState();
  state.bureau = {
    id: createUUID(),
    orgName,
    voterCode,
    adminLogin,
    adminPassHash: await hashPassword(adminPass)
  };

  saveState(state);
  currentAdminLoggedIn = true;
  e.target.reset();
  showToast("Bureau créé avec succès.");
  switchView("dashboardView");
});

document.getElementById("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const state = loadState();
  if (!state.bureau) {
    showToast("Aucun bureau créé sur cet appareil.");
    return;
  }

  const login = document.getElementById("loginInput").value.trim();
  const passHash = await hashPassword(document.getElementById("passwordInput").value);

  if (login === state.bureau.adminLogin && passHash === state.bureau.adminPassHash) {
    currentAdminLoggedIn = true;
    e.target.reset();
    showToast("Connexion réussie.");
    switchView("dashboardView");
  } else {
    showToast("Identifiants incorrects.");
  }
});

document.getElementById("btnLogout").addEventListener("click", () => {
  currentAdminLoggedIn = false;
  switchView("homeView");
});

document.getElementById("btnOpenPoll").addEventListener("click", () => {
  const state = loadState();
  if (state.posts.length === 0) {
    showToast("Ajoutez au moins un poste avant d'ouvrir le vote.");
    return;
  }
  const durationMin = Number(document.getElementById("pollDurationInput").value) || 60;
  state.status = "OPEN";
  state.durationMinutes = durationMin;
  state.endsAt = Date.now() + durationMin * 60 * 1000;
  saveState(state);
  showToast("Scrutin ouvert.");
  renderAll();
});

document.getElementById("btnClosePoll").addEventListener("click", () => {
  const state = loadState();
  state.status = "CLOSED";
  saveState(state);
  showToast("Scrutin clôturé.");
  renderAll();
});

document.getElementById("addPostForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const title = document.getElementById("postTitleInput").value.trim();
  if (!title) return;

  const state = loadState();
  state.posts.push({ id: createUUID(), title });
  saveState(state);
  e.target.reset();
  showToast("Poste ajouté.");
  renderAll();
});

document.getElementById("addCandidateForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const postId = document.getElementById("candidatePostSelect").value;
  const firstName = document.getElementById("candidateFirstName").value.trim();
  const lastName = document.getElementById("candidateLastName").value.trim();
  const file = document.getElementById("candidatePhotoInput").files[0];

  try {
    const photoDataUrl = await compressImageFile(file);
    const state = loadState();
    state.candidates.push({
      id: createUUID(),
      postId,
      firstName,
      lastName,
      photoDataUrl,
      status: "PENDING"
    });
    saveState(state);
    e.target.reset();
    showToast("Candidature enregistrée.");
    renderAll();
  } catch (err) {
    showToast(err.message);
  }
});

document.getElementById("voterAuthForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const state = loadState();
  checkPollExpiration(state);

  if (!state.bureau) {
    showToast("Aucun bureau disponible.");
    return;
  }
  if (state.status !== "OPEN") {
    showToast("Le scrutin est fermé.");
    return;
  }

  const code = document.getElementById("voterAccessCodeInput").value.trim();
  const rawToken = document.getElementById("voterTokenInput").value.trim().toUpperCase();

  if (code !== state.bureau.voterCode) {
    showToast("Code d'accès invalide.");
    return;
  }
  if (!rawToken) {
    showToast("Saisissez votre jeton électeur.");
    return;
  }

  const tokenHash = await hashPassword(`${state.bureau.id}:${rawToken}`);
  if (state.turnout.some((entry) => entry.tokenHash === tokenHash)) {
    showToast("Ce jeton a déjà participé au vote.");
    return;
  }

  currentVoterToken = tokenHash;
  e.target.reset();
  switchView("votingBoothView");
});

document.getElementById("btnLeaveBooth").addEventListener("click", () => {
  currentVoterToken = null;
  switchView("homeView");
});

document.getElementById("ballotForm").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!currentVoterToken) return;

  const state = loadState();
  checkPollExpiration(state);

  if (state.status !== "OPEN") {
    currentVoterToken = null;
    showToast("Le scrutin est clôturé.");
    switchView("homeView");
    return;
  }

  if (state.turnout.some((entry) => entry.tokenHash === currentVoterToken)) {
    currentVoterToken = null;
    showToast("Vote déjà enregistré.");
    switchView("homeView");
    return;
  }

  const formData = new FormData(e.target);
  const newBallots = [];

  for (const post of state.posts) {
    const approved = state.candidates.filter(
      (c) => c.postId === post.id && c.status === "APPROVED"
    );
    if (approved.length === 0) continue;

    const chosenId = formData.get(`post_${post.id}`);
    if (!approved.some((c) => c.id === chosenId)) {
      showToast(`Sélection requise pour "${post.title}".`);
      return;
    }

    newBallots.push({
      ballotId: createUUID(),
      postId: post.id,
      candidateId: chosenId
    });
  }

  state.turnout.push({ tokenHash: currentVoterToken, votedAt: Date.now() });
  state.ballots.push(...newBallots);

  try {
    saveState(state);
    currentVoterToken = null;
    showToast("Votre vote a été enregistré en toute transparence.");
    switchView("homeView");
  } catch (err) {
    showToast(err.message);
  }
});

document.getElementById("btnResetDemo").addEventListener("click", () => {
  if (!confirm("Réinitialiser toutes les données locales de VoteBureau ?")) return;
  localStorage.removeItem(STORAGE_KEY);
  currentAdminLoggedIn = false;
  currentVoterToken = null;
  showToast("Données réinitialisées.");
  switchView("homeView");
});

switchView("homeView");