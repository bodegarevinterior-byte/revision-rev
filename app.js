import { firebaseConfig } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  collection,
  getDocs,
  query,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// ==========================
// CONFIG APPSHEET
// ==========================
const APPSHEET_APP_ID = "134208bd-92de-4550-b09a-657cb1cbdf2e";
const APPSHEET_ACCESS_KEY = "V2-1yk0i-hFZLD-4XZ3z-n5RCB-Cl6iS-MocBD-nFdJb-Cta9q";

const FACTURAS_TABLE = "FACTURAS";
const SALIDAS_TABLE = "SALIDAS FACTURAS";
const STOCK_TABLE = "STOCK SAP";

const APPSHEET_FACTURAS_VIEW_URL =
  "https://www.appsheet.com/start/134208bd-92de-4550-b09a-657cb1cbdf2e#view=FACTURAS";

// ==========================
// FIREBASE
// ==========================
const firebaseApp = initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp);

// ==========================
// UI
// ==========================
const orderInfoEl = document.getElementById("order-info");
const statusMessageEl = document.getElementById("status-message");
const itemsContainerEl = document.getElementById("items-container");
const refreshBtn = document.getElementById("refresh-btn");
const addItemBtn = document.getElementById("add-item-btn");
const stepTitleEl = document.getElementById("step-title");
const stepDescriptionEl = document.getElementById("step-description");
const addItemHelpEl = document.getElementById("add-item-help");

// ==========================
// URL PARAMS
// ==========================
const urlParams = new URLSearchParams(window.location.search);
const ordenId = urlParams.get("ordenId");
const reviewUser = urlParams.get("user") || "WEB";

// ==========================
// STATE
// ==========================
let currentItems = [];
let currentReviewItemsMap = {};
let currentReviewHeader = null;
let currentFacturaRow = null;

// ==========================
// HELPERS
// ==========================
function setStatus(message) {
  statusMessageEl.textContent = message;
}

function formatCurrency(value) {
  const num = Number(value || 0);
  return new Intl.NumberFormat("es-GT", {
    style: "currency",
    currency: "GTQ",
    minimumFractionDigits: 2
  }).format(num);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeString(value) {
  return String(value ?? "").trim();
}

function isSameOrderId(rowOrderId, currentOrderId) {
  return normalizeString(rowOrderId) === normalizeString(currentOrderId);
}

function buildAppSheetFileUrl(tableName, fileName) {
  const cleanFile = normalizeString(fileName);
  if (!cleanFile) return "";
  return `https://www.appsheet.com/template/gettablefileurl?appName=${encodeURIComponent(APPSHEET_APP_ID)}&tableName=${encodeURIComponent(tableName)}&fileName=${encodeURIComponent(cleanFile)}`;
}

function getImageCandidates(item) {
  const imagenUrl =
    normalizeString(item["IMAGEN URL"]) ||
    normalizeString(item["Imagen URL"]) ||
    normalizeString(item["imagen url"]) ||
    normalizeString(item["imagen_url"]) ||
    normalizeString(item["IMAGEN_URL"]);

  const directWebImage =
    normalizeString(item["IMAGEN WEB"]) ||
    normalizeString(item["Imagen sap"]) ||
    normalizeString(item["IMAGEN SAP"]);

  const rawImage = normalizeString(item.IMAGEN);

  const candidates = [];

  if (imagenUrl) {
    candidates.push(imagenUrl);
  }

  if (directWebImage) {
    candidates.push(directWebImage);
  }

  if (rawImage) {
    if (rawImage.startsWith("http://") || rawImage.startsWith("https://")) {
      candidates.push(rawImage);
    } else {
      candidates.push(
        buildAppSheetFileUrl(STOCK_TABLE, rawImage),
        buildAppSheetFileUrl(SALIDAS_TABLE, rawImage)
      );
    }
  }

  return [...new Set(candidates.filter(Boolean))];
}

function getItemCode(item) {
  return (
    normalizeString(item.CODIGO_ESCANEO) ||
    normalizeString(item.CODIGO_SCAN) ||
    normalizeString(item.PRODUCTOS) ||
    "Sin codigo"
  );
}

function getItemPrice(item) {
  return item["PRECIO NUEVO"] ?? item.PRECIO ?? 0;
}

function extractRows(result) {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.Rows)) return result.Rows;
  if (Array.isArray(result?.rows)) return result.rows;
  if (Array.isArray(result?.Result)) return result.Result;
  if (Array.isArray(result?.result)) return result.result;
  return [];
}

function createImageElement(item) {
  const wrapper = document.createElement("div");
  wrapper.className = "item-image";

  const candidates = getImageCandidates(item);

  if (!candidates.length) {
    wrapper.innerHTML = "<span>Sin imagen</span>";
    return wrapper;
  }

  const img = document.createElement("img");
  let currentIndex = 0;

  img.alt = "Imagen del item";
  img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  img.src = candidates[currentIndex];

  img.onerror = () => {
    currentIndex += 1;
    if (currentIndex < candidates.length) {
      img.src = candidates[currentIndex];
    } else {
      wrapper.innerHTML = "<span>Sin imagen</span>";
    }
  };

  wrapper.appendChild(img);
  return wrapper;
}

function getReviewState(reviewData = {}) {
  return {
    revisado: !!reviewData.salidaChecked,
    noVa: !!reviewData.noVaFisico,
    obs: normalizeString(reviewData.obsRevisionItem),
    seQuedoCliente: !!reviewData.seQuedoCliente,
    regresoEstudio: !!reviewData.regresoEstudio
  };
}

function getCurrentStep() {
  return Number(currentReviewHeader?.step || 1);
}

function getCardClassForStep(reviewData = {}, mode = "default") {
  const { revisado, noVa, seQuedoCliente, regresoEstudio } = getReviewState(reviewData);

  if (mode === "kept-locked") return "item-card locked-keep";
  if (mode === "step3-candidate") {
    if (regresoEstudio) return "item-card regreso";
    return "item-card";
  }

  const step = getCurrentStep();

  if (step === 1) {
    if (noVa) return "item-card no-va";
    if (revisado) return "item-card checked";
    return "item-card";
  }

  if (step === 2) {
    if (seQuedoCliente) return "item-card se-queda";
    return "item-card";
  }

  return "item-card";
}

function openAddItemForm() {
  window.open(APPSHEET_FACTURAS_VIEW_URL, "_blank", "noopener,noreferrer");
}

function getStep2Items(items, reviewMap) {
  return items.filter((item) => {
    const reviewData = reviewMap[item.ID] || {};
    const { revisado, noVa } = getReviewState(reviewData);
    return revisado && !noVa;
  });
}

function getStep3KeptItems(items, reviewMap) {
  return items.filter((item) => {
    const reviewData = reviewMap[item.ID] || {};
    const { seQuedoCliente, noVa } = getReviewState(reviewData);
    return seQuedoCliente && !noVa;
  });
}

function getStep3ReturnCandidates(items, reviewMap) {
  return items.filter((item) => {
    const reviewData = reviewMap[item.ID] || {};
    const { revisado, noVa, seQuedoCliente } = getReviewState(reviewData);
    return revisado && !noVa && !seQuedoCliente;
  });
}

function toAppSheetDateTimeString(date = new Date()) {
  return date.toISOString();
}

// ==========================
// APPSHEET API
// ==========================
async function appsheetRequest(tableName, action, rows = [], selector = "") {
  const url = `https://www.appsheet.com/api/v2/apps/${APPSHEET_APP_ID}/tables/${encodeURIComponent(tableName)}/Action`;

  const body = {
    Action: action,
    Properties: {
      Locale: "es-GT",
      Timezone: "America/Guatemala"
    },
    Rows: rows
  };

  if (selector) {
    body.Properties.Selector = selector;
  }

  const response = await fetch(url, {
    method: "POST",
    headers: {
      ApplicationAccessKey: APPSHEET_ACCESS_KEY,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });

  const rawText = await response.text();

  if (!response.ok) {
    throw new Error(`Error AppSheet (${tableName}): ${rawText}`);
  }

  try {
    return JSON.parse(rawText);
  } catch (e) {
    throw new Error(`No se pudo parsear JSON de ${tableName}: ${rawText}`);
  }
}

async function getFacturaRow(currentOrdenId) {
  const result = await appsheetRequest(FACTURAS_TABLE, "Find", [], "");
  const rows = extractRows(result);
  return rows.find((row) => isSameOrderId(row["ORDEN ID"], currentOrdenId)) || null;
}

async function getSalidasByOrdenId(currentOrdenId) {
  const result = await appsheetRequest(SALIDAS_TABLE, "Find", [], "");
  const rows = extractRows(result);
  return rows.filter((row) => isSameOrderId(row["ORDEN ID"], currentOrdenId));
}

async function updateSalidasInAppSheet() {
  const now = toAppSheetDateTimeString(new Date());

  const rowsToEdit = currentItems.map((item) => {
    const reviewData = currentReviewItemsMap[item.ID] || {};
    const { noVa, obs, seQuedoCliente, regresoEstudio } = getReviewState(reviewData);

    let estadoRevisionItem = "";
    let obsRevisionItem = obs || "";

    if (noVa) {
      estadoRevisionItem = "ELIMINAR";
      if (!obsRevisionItem) obsRevisionItem = "No va fisico";
    } else if (seQuedoCliente) {
      estadoRevisionItem = "OK";
    } else if (regresoEstudio) {
      estadoRevisionItem = "ELIMINAR";
      if (!obsRevisionItem) obsRevisionItem = "Regreso al estudio";
    }

    return {
      ID: item.ID,
      "ESTADO REVISION ITEM": estadoRevisionItem,
      "OBS REVISION ITEM": obsRevisionItem,
      "FECHA REVISION ITEM": now,
      "USUARIO REVISION ITEM": reviewUser
    };
  });

  await appsheetRequest(SALIDAS_TABLE, "Edit", rowsToEdit);
}

async function updateFacturaInAppSheet() {
  if (!currentFacturaRow || !currentFacturaRow["ORDEN ID"]) {
    throw new Error("No se encontro la fila de FACTURAS o falta ORDEN ID.");
  }

  const now = toAppSheetDateTimeString(new Date());

  await appsheetRequest(FACTURAS_TABLE, "Edit", [
    {
      "ORDEN ID": currentFacturaRow["ORDEN ID"],
      "STATUS REVISION": "COMPLETO",
      "FECHA REVISION COMPLETA": now,
      "USUARIO REVISION COMPLETA": reviewUser
    }
  ]);
}

// ==========================
// FIREBASE
// ==========================
async function ensureReviewHeader() {
  const ref = doc(db, "reviews", String(ordenId));
  const snap = await getDoc(ref);

  if (!snap.exists()) {
    await setDoc(ref, {
      ordenId: String(ordenId),
      statusRevision: "EN_PROCESO",
      step: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      reviewedBy: reviewUser
    });
    currentReviewHeader = {
      ordenId: String(ordenId),
      statusRevision: "EN_PROCESO",
      step: 1,
      reviewedBy: reviewUser
    };
    return;
  }

  currentReviewHeader = snap.data();
}

async function loadReviewItems() {
  const q = query(collection(db, "reviewItems"), where("ordenId", "==", String(ordenId)));
  const snap = await getDocs(q);

  const map = {};
  snap.forEach((docSnap) => {
    const data = docSnap.data();
    map[data.salidaFacturaId] = data;
  });

  return map;
}

async function saveReviewHeader(partialData) {
  const reviewRef = doc(db, "reviews", String(ordenId));
  await setDoc(
    reviewRef,
    {
      updatedAt: new Date().toISOString(),
      reviewedBy: reviewUser,
      ...partialData
    },
    { merge: true }
  );

  currentReviewHeader = {
    ...(currentReviewHeader || {}),
    ...partialData,
    reviewedBy: reviewUser
  };
}

async function saveReviewItem(item, partialData) {
  const ref = doc(db, "reviewItems", `${ordenId}_${item.ID}`);

  await setDoc(
    ref,
    {
      ordenId: String(ordenId),
      salidaFacturaId: item.ID,
      codigo: getItemCode(item),
      descripcion: item.DESCRIPCION || "",
      imagen: item.IMAGEN || "",
      cantidad: item.CANTIDAD || 0,
      precio: getItemPrice(item),
      total: item.TOTAL || 0,
      updatedAt: new Date().toISOString(),
      updatedBy: reviewUser,
      ...partialData
    },
    { merge: true }
  );

  currentReviewItemsMap[item.ID] = {
    ...(currentReviewItemsMap[item.ID] || {}),
    ...partialData
  };

  await saveReviewHeader({
    statusRevision: "EN_PROCESO"
  });
}

// ==========================
// VALIDATIONS
// ==========================
function validateStep1(items, reviewMap) {
  const errors = [];

  for (const item of items) {
    const reviewData = reviewMap[item.ID] || {};
    const { revisado, noVa, obs } = getReviewState(reviewData);

    if (!revisado && !noVa) {
      errors.push(`Falta decidir el item: ${item.DESCRIPCION || item.ID}`);
      continue;
    }

    if (noVa && !obs) {
      errors.push(`Falta observacion en item NO VA: ${item.DESCRIPCION || item.ID}`);
    }
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

function validateStep2(items) {
  const errors = [];

  if (!items.length) {
    errors.push("No hay items disponibles para el paso 2.");
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

function validateStep3(items, reviewMap) {
  const errors = [];

  for (const item of items) {
    const reviewData = reviewMap[item.ID] || {};
    const { regresoEstudio } = getReviewState(reviewData);

    if (!regresoEstudio) {
      errors.push(`Falta confirmar regreso al estudio en: ${item.DESCRIPCION || item.ID}`);
    }
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

// ==========================
// STEP UI
// ==========================
function updateStepHeader() {
  const step = getCurrentStep();

  if (step === 1) {
    stepTitleEl.textContent = "Paso 1: Revision inicial";
    stepDescriptionEl.textContent =
      "Marca cada item como revisado. Si un item esta en sistema pero no va fisico, podras marcarlo como “No va”.";
    addItemHelpEl.style.display = "";
    addItemBtn.style.display = "";
    addItemHelpEl.textContent =
      "Si falta un producto en sistema, pulsa “Agregar item faltante”. Se abrira AppSheet en FACTURAS. Agrega el item en la orden correcta, vuelve a esta pantalla y se refrescara sola; si no, pulsa “Refrescar”.";
    return;
  }

  if (step === 2) {
    stepTitleEl.textContent = "Paso 2: Items que se quedan con el cliente";
    stepDescriptionEl.textContent =
      "Marca los items que se quedan con el cliente. Solo aparecen los items que si pasaron la revision inicial.";
    addItemHelpEl.style.display = "none";
    addItemBtn.style.display = "none";
    return;
  }

  if (step === 3) {
    stepTitleEl.textContent = "Paso 3: Regreso al estudio";
    stepDescriptionEl.textContent =
      "Los items que se quedaron con el cliente aparecen identificados. Marca solo los que debian regresar al estudio.";
    addItemHelpEl.style.display = "none";
    addItemBtn.style.display = "none";
    return;
  }

  stepTitleEl.textContent = `Paso ${step}`;
  stepDescriptionEl.textContent = "Continuacion del flujo.";
  addItemHelpEl.style.display = "none";
  addItemBtn.style.display = "none";
}

function renderStepFooter(items, reviewMap) {
  const oldFooter = document.getElementById("step-footer");
  if (oldFooter) oldFooter.remove();

  const footer = document.createElement("section");
  footer.className = "status-box";
  footer.id = "step-footer";

  const step = getCurrentStep();
  const summary = document.createElement("div");
  summary.style.marginBottom = "14px";
  summary.style.fontSize = "16px";

  const buttonRow = document.createElement("div");
  buttonRow.style.display = "flex";
  buttonRow.style.gap = "12px";
  buttonRow.style.flexWrap = "wrap";

  const button = document.createElement("button");
  button.type = "button";
  button.className = "step-footer-button";

  if (step === 1) {
    const validation = validateStep1(items, reviewMap);
    summary.textContent = validation.valid
      ? "Paso 1 completo. Ya puedes continuar al siguiente paso."
      : `Pendientes del paso 1: ${validation.errors.length}`;
    button.textContent = "Validar paso 1";

    button.addEventListener("click", async () => {
      const check = validateStep1(currentItems, currentReviewItemsMap);

      if (!check.valid) {
        alert("Aun no puedes continuar.\n\n" + check.errors.slice(0, 10).join("\n"));
        return;
      }

      await saveReviewHeader({ step: 2 });
      alert("Paso 1 validado correctamente. El siguiente paso sera definir que items se quedan con el cliente.");
      renderCurrentStep();
    });
  } else if (step === 2) {
    const validItems = getStep2Items(currentItems, currentReviewItemsMap);
    const validation = validateStep2(validItems);

    const selectedCount = validItems.filter((item) => {
      const reviewData = reviewMap[item.ID] || {};
      return !!reviewData.seQuedoCliente;
    }).length;

    summary.textContent = validation.valid
      ? `Items seleccionados para quedarse con cliente: ${selectedCount}`
      : validation.errors.join(" ");

    button.textContent = "Validar paso 2";

    button.addEventListener("click", async () => {
      const check = validateStep2(getStep2Items(currentItems, currentReviewItemsMap));

      if (!check.valid) {
        alert("Aun no puedes continuar.\n\n" + check.errors.join("\n"));
        return;
      }

      await saveReviewHeader({ step: 3 });
      alert("Paso 2 validado correctamente. El siguiente paso sera confirmar que regreso al estudio.");
      renderCurrentStep();
    });
  } else if (step === 3) {
    const candidates = getStep3ReturnCandidates(currentItems, currentReviewItemsMap);
    const kept = getStep3KeptItems(currentItems, currentReviewItemsMap);
    const validation = validateStep3(candidates, reviewMap);

    summary.textContent = validation.valid
      ? `Listo para finalizar. Se quedan con cliente: ${kept.length}. Debian regresar: ${candidates.length}.`
      : `Pendientes del paso 3: ${validation.errors.length}`;

    button.textContent = "Finalizar revision y guardar";

    button.addEventListener("click", async () => {
      const check = validateStep3(
        getStep3ReturnCandidates(currentItems, currentReviewItemsMap),
        currentReviewItemsMap
      );

      if (!check.valid) {
        alert("Aun no puedes finalizar.\n\n" + check.errors.slice(0, 10).join("\n"));
        return;
      }

      try {
        button.disabled = true;
        button.textContent = "Guardando...";

        await updateSalidasInAppSheet();
        await updateFacturaInAppSheet();

        await saveReviewHeader({
          statusRevision: "COMPLETO",
          completedAt: new Date().toISOString(),
          step: 4
        });

        setStatus("Revision finalizada correctamente. Ya puedes volver a AppSheet y usar APLICAR REVISION.");
        alert("Revision finalizada y guardada en AppSheet. Ahora en AppSheet ya deberia aparecer STATUS REVISION = COMPLETO.");
        renderCurrentStep();
      } catch (error) {
        console.error(error);
        alert(`Error al guardar en AppSheet: ${error.message}`);
      } finally {
        button.disabled = false;
        button.textContent = "Finalizar revision y guardar";
      }
    });
  }

  buttonRow.appendChild(button);
  footer.appendChild(summary);
  footer.appendChild(buttonRow);

  itemsContainerEl.parentElement.appendChild(footer);
}

// ==========================
// CARD BUILDERS
// ==========================
function buildCommonCardContent(item) {
  const code = escapeHtml(getItemCode(item));
  const description = escapeHtml(item.DESCRIPCION || "Sin descripcion");
  const quantity = escapeHtml(item.CANTIDAD ?? "");
  const price = escapeHtml(formatCurrency(getItemPrice(item)));
  const total = escapeHtml(formatCurrency(item.TOTAL || 0));

  const content = document.createElement("div");
  content.className = "item-content";
  content.innerHTML = `
    <div class="item-code">${code}</div>
    <div class="item-description">${description}</div>
    <div class="item-meta">
      <span>Cantidad: ${quantity}</span>
      <span>Precio: ${price}</span>
    </div>
    <div class="item-total">Total: ${total}</div>
  `;

  return content;
}

// ==========================
// STEP 1 RENDER
// ==========================
function renderStep1Items(items, reviewMap = {}) {
  itemsContainerEl.innerHTML = "";

  if (!items.length) {
    itemsContainerEl.innerHTML = `<div class="empty-state">No se encontraron items para esta orden.</div>`;
    return;
  }

  items.forEach((item) => {
    const reviewData = reviewMap[item.ID] || {};
    const { revisado, noVa, obs } = getReviewState(reviewData);

    const card = document.createElement("article");
    card.className = getCardClassForStep(reviewData);

    const imageElement = createImageElement(item);
    const content = buildCommonCardContent(item);

    const controls = document.createElement("div");
    controls.innerHTML = `
      <div class="item-actions action-zone" style="margin-top:14px;">
        <label>
          <input type="checkbox" class="chk-revisado" ${revisado ? "checked" : ""}>
          Revisado
        </label>
      </div>

      <div class="item-actions action-zone" style="margin-top:6px;">
        <label>
          <input type="checkbox" class="chk-no-va" ${noVa ? "checked" : ""}>
          No va
        </label>
      </div>

      <div class="obs-block action-zone" style="margin-top:10px; ${noVa ? "" : "display:none;"}">
        <textarea class="obs-textarea" placeholder="Escribe por que este item no va fisico..." style="width:100%; min-height:80px; border-radius:10px; border:1px solid #cbd5e1; padding:10px; font-family:Arial;">${escapeHtml(obs)}</textarea>
      </div>
    `;

    content.appendChild(controls);

    const chkRevisado = content.querySelector(".chk-revisado");
    const chkNoVa = content.querySelector(".chk-no-va");
    const obsBlock = content.querySelector(".obs-block");
    const obsTextarea = content.querySelector(".obs-textarea");

    async function applyRevisado(value) {
      if (value) {
        chkRevisado.checked = true;
        chkNoVa.checked = false;
        obsBlock.style.display = "none";
        obsTextarea.value = "";

        await saveReviewItem(item, {
          salidaChecked: true,
          noVaFisico: false,
          obsRevisionItem: ""
        });
      } else {
        chkRevisado.checked = false;

        await saveReviewItem(item, {
          salidaChecked: false
        });
      }

      card.className = getCardClassForStep(currentReviewItemsMap[item.ID]);
      renderStepFooter(currentItems, currentReviewItemsMap);
    }

    async function applyNoVa(value) {
      if (value) {
        chkNoVa.checked = true;
        chkRevisado.checked = false;
        obsBlock.style.display = "";

        await saveReviewItem(item, {
          salidaChecked: false,
          noVaFisico: true,
          obsRevisionItem: obsTextarea.value || "",
          seQuedoCliente: false,
          regresoEstudio: false
        });
      } else {
        chkNoVa.checked = false;
        obsBlock.style.display = "none";
        obsTextarea.value = "";

        await saveReviewItem(item, {
          noVaFisico: false,
          obsRevisionItem: ""
        });
      }

      card.className = getCardClassForStep(currentReviewItemsMap[item.ID]);
      renderStepFooter(currentItems, currentReviewItemsMap);
    }

    chkRevisado.addEventListener("change", async (e) => {
      e.stopPropagation();
      await applyRevisado(e.target.checked);
    });

    chkNoVa.addEventListener("change", async (e) => {
      e.stopPropagation();
      await applyNoVa(e.target.checked);
    });

    obsTextarea.addEventListener("click", (e) => {
      e.stopPropagation();
    });

    obsTextarea.addEventListener("blur", async () => {
      if (!chkNoVa.checked) return;

      await saveReviewItem(item, {
        obsRevisionItem: obsTextarea.value || ""
      });

      renderStepFooter(currentItems, currentReviewItemsMap);
    });

    content.querySelectorAll(".action-zone").forEach((zone) => {
      zone.addEventListener("click", (e) => {
        e.stopPropagation();
      });
    });

    card.addEventListener("click", async () => {
      if (chkNoVa.checked) return;
      await applyRevisado(!chkRevisado.checked ? true : false);
    });

    card.appendChild(imageElement);
    card.appendChild(content);
    itemsContainerEl.appendChild(card);
  });

  renderStepFooter(items, reviewMap);
}

// ==========================
// STEP 2 RENDER
// ==========================
function renderStep2Items(items, reviewMap = {}) {
  itemsContainerEl.innerHTML = "";

  const validItems = getStep2Items(items, reviewMap);

  if (!validItems.length) {
    itemsContainerEl.innerHTML = `<div class="empty-state">No hay items disponibles para este paso. Revisa el paso 1.</div>`;
    renderStepFooter(validItems, reviewMap);
    return;
  }

  validItems.forEach((item) => {
    const reviewData = reviewMap[item.ID] || {};
    const { seQuedoCliente } = getReviewState(reviewData);

    const card = document.createElement("article");
    card.className = getCardClassForStep(reviewData);

    const imageElement = createImageElement(item);
    const content = buildCommonCardContent(item);

    const controls = document.createElement("div");
    controls.innerHTML = `
      <div class="item-actions action-zone" style="margin-top:14px;">
        <label>
          <input type="checkbox" class="chk-se-queda" ${seQuedoCliente ? "checked" : ""}>
          Se queda con cliente
        </label>
      </div>
    `;

    content.appendChild(controls);

    const chkSeQueda = content.querySelector(".chk-se-queda");

    async function applySeQueda(value) {
      chkSeQueda.checked = value;

      await saveReviewItem(item, {
        seQuedoCliente: value,
        regresoEstudio: false
      });

      card.className = getCardClassForStep(currentReviewItemsMap[item.ID]);
      renderStepFooter(currentItems, currentReviewItemsMap);
    }

    chkSeQueda.addEventListener("change", async (e) => {
      e.stopPropagation();
      await applySeQueda(e.target.checked);
    });

    content.querySelectorAll(".action-zone").forEach((zone) => {
      zone.addEventListener("click", (e) => {
        e.stopPropagation();
      });
    });

    card.addEventListener("click", async () => {
      await applySeQueda(!chkSeQueda.checked);
    });

    card.appendChild(imageElement);
    card.appendChild(content);
    itemsContainerEl.appendChild(card);
  });

  renderStepFooter(validItems, reviewMap);
}

// ==========================
// STEP 3 RENDER
// ==========================
function renderLockedKeepCard(item) {
  const card = document.createElement("article");
  card.className = getCardClassForStep({}, "kept-locked");

  const imageElement = createImageElement(item);
  const content = buildCommonCardContent(item);

  const badge = document.createElement("div");
  badge.className = "item-badge";
  badge.textContent = "SE QUEDA CON CLIENTE";

  content.appendChild(badge);
  card.appendChild(imageElement);
  card.appendChild(content);

  return card;
}

function renderStep3CandidateCard(item, reviewData) {
  const { regresoEstudio } = getReviewState(reviewData);

  const card = document.createElement("article");
  card.className = getCardClassForStep(reviewData, "step3-candidate");

  const imageElement = createImageElement(item);
  const content = buildCommonCardContent(item);

  const controls = document.createElement("div");
  controls.innerHTML = `
    <div class="item-actions action-zone" style="margin-top:14px;">
      <label>
        <input type="checkbox" class="chk-regreso" ${regresoEstudio ? "checked" : ""}>
        Regreso al estudio
      </label>
    </div>
  `;

  content.appendChild(controls);

  const chkRegreso = content.querySelector(".chk-regreso");

  async function applyRegreso(value) {
    chkRegreso.checked = value;

    await saveReviewItem(item, {
      regresoEstudio: value
    });

    card.className = getCardClassForStep(currentReviewItemsMap[item.ID], "step3-candidate");
    renderStepFooter(currentItems, currentReviewItemsMap);
  }

  chkRegreso.addEventListener("change", async (e) => {
    e.stopPropagation();
    await applyRegreso(e.target.checked);
  });

  content.querySelectorAll(".action-zone").forEach((zone) => {
    zone.addEventListener("click", (e) => {
      e.stopPropagation();
    });
  });

  card.addEventListener("click", async () => {
    await applyRegreso(!chkRegreso.checked);
  });

  card.appendChild(imageElement);
  card.appendChild(content);

  return card;
}

function renderStep3Items(items, reviewMap = {}) {
  itemsContainerEl.innerHTML = "";

  const keptItems = getStep3KeptItems(items, reviewMap);
  const returnCandidates = getStep3ReturnCandidates(items, reviewMap);

  if (!keptItems.length && !returnCandidates.length) {
    itemsContainerEl.innerHTML = `<div class="empty-state">No hay items para el paso 3. Revisa los pasos anteriores.</div>`;
    renderStepFooter(returnCandidates, reviewMap);
    return;
  }

  if (keptItems.length) {
    const keptSection = document.createElement("section");
    keptSection.className = "step3-section";

    const keptTitle = document.createElement("h3");
    keptTitle.className = "step3-section-title";
    keptTitle.textContent = "Items que se quedan con cliente";

    const keptGrid = document.createElement("div");
    keptGrid.className = "items-grid";

    keptItems.forEach((item) => {
      keptGrid.appendChild(renderLockedKeepCard(item));
    });

    keptSection.appendChild(keptTitle);
    keptSection.appendChild(keptGrid);
    itemsContainerEl.appendChild(keptSection);
  }

  if (returnCandidates.length) {
    const returnSection = document.createElement("section");
    returnSection.className = "step3-section";

    const returnTitle = document.createElement("h3");
    returnTitle.className = "step3-section-title";
    returnTitle.textContent = "Items que deben regresar al estudio";

    const returnGrid = document.createElement("div");
    returnGrid.className = "items-grid";

    returnCandidates.forEach((item) => {
      const reviewData = reviewMap[item.ID] || {};
      returnGrid.appendChild(renderStep3CandidateCard(item, reviewData));
    });

    returnSection.appendChild(returnTitle);
    returnSection.appendChild(returnGrid);
    itemsContainerEl.appendChild(returnSection);
  }

  renderStepFooter(returnCandidates, reviewMap);
}

// ==========================
// MAIN RENDER
// ==========================
function renderCurrentStep() {
  updateStepHeader();

  const step = getCurrentStep();

  if (step === 1) {
    renderStep1Items(currentItems, currentReviewItemsMap);
    return;
  }

  if (step === 2) {
    renderStep2Items(currentItems, currentReviewItemsMap);
    return;
  }

  if (step === 3) {
    renderStep3Items(currentItems, currentReviewItemsMap);
    return;
  }

  if (step >= 4) {
    itemsContainerEl.innerHTML = `<div class="empty-state">Revision completada. Vuelve a AppSheet y usa el boton APLICAR REVISION.</div>`;
    const oldFooter = document.getElementById("step-footer");
    if (oldFooter) oldFooter.remove();
    stepTitleEl.textContent = "Revision completada";
    stepDescriptionEl.textContent = "Los datos ya fueron guardados en AppSheet.";
    addItemHelpEl.style.display = "none";
    addItemBtn.style.display = "none";
    return;
  }

  itemsContainerEl.innerHTML = `<div class="empty-state">Paso ${step} aun no construido en esta version.</div>`;
}

// ==========================
// LOAD
// ==========================
async function loadPage() {
  try {
    if (!ordenId) {
      setStatus("Falta el parametro ordenId en la URL.");
      orderInfoEl.textContent = "Orden no especificada";
      return;
    }

    setStatus("Cargando revision...");
    orderInfoEl.textContent = `Orden: ${ordenId}`;

    await ensureReviewHeader();

    const [factura, items, reviewItemsMap] = await Promise.all([
      getFacturaRow(ordenId),
      getSalidasByOrdenId(ordenId),
      loadReviewItems()
    ]);

    currentFacturaRow = factura;
    currentItems = items;
    currentReviewItemsMap = reviewItemsMap;

    renderCurrentStep();

    if (factura && factura.CLIENTE) {
      orderInfoEl.textContent = `Orden: ${ordenId} | Cliente: ${factura.CLIENTE}`;
    } else {
      orderInfoEl.textContent = `Orden: ${ordenId}`;
    }

    setStatus(`Se cargaron ${items.length} item(s).`);
  } catch (error) {
    console.error(error);
    setStatus(`Error: ${error.message}`);
  }
}

refreshBtn.addEventListener("click", loadPage);

addItemBtn.addEventListener("click", () => {
  openAddItemForm();
});

window.addEventListener("focus", loadPage);

loadPage();