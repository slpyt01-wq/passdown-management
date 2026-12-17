const $ = id => document.getElementById(id);

let me = null;
let dept = "PERSONAL";
let sections = {};
let records = [];
let noticeTimer = null;
let dateMode = "today";
let recordsHidden = false;
let recordView = "section";
let queueView = "all";
const collapsedSections = new Set();
const expandedRecords = new Set();
const HIDDEN_SECTIONS = new Set();
const SECTION_ORDER = [
    "Reminders for Personal", "Personal Account Issues", "Need to Re-login",
    "Final Balance", "Reminders for MCG", "MCG Wallet Issues",
    "Working Hours Change", "New Accounts", "Replacement",
    "Permanently Stopped", "Permanently Closed Accounts", "Deleted",
    "Cloud / Kinton"
];


// ======================================================
// DATE HELPERS
// ======================================================

function localDate(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
}

function today() {
    return localDate();
}

function shiftDate(value, amount) {
    const d = new Date(`${value}T12:00:00`);
    d.setDate(d.getDate() + amount);
    return localDate(d);
}

function formatDate(value) {
    if (!value) return "";

    const d = new Date(`${value}T12:00:00`);

    return d.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric"
    });
}

function updateClock() {
    if ($("currentDateDisplay")) {
        $("currentDateDisplay").textContent =
            new Date().toLocaleDateString(undefined, {
                weekday: "long",
                year: "numeric",
                month: "long",
                day: "numeric"
            });
    }

    if ($("currentTimeDisplay")) {
        $("currentTimeDisplay").textContent =
            new Date().toLocaleTimeString(undefined, {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit"
            });
    }
}

function updateDateLabel() {
    const label = $("selectedDateLabel");
    if (!label) return;

    if (dateMode === "all") {
        label.textContent = "Showing records from all dates";
    } else if (dateMode === "range") {
        label.textContent =
            `Showing ${formatDate($("fromDate")?.value)} to ${formatDate($("toDate")?.value)}`;
    } else {
        label.textContent =
            `Showing records for ${formatDate($("datePick")?.value)}`;
    }
}

function setDateMode(mode) {
    dateMode = mode;

    const activeIds = {
        yesterday: "yesterdayBtn",
        today: "todayBtn",
        tomorrow: "tomorrowBtn",
        all: "allDatesBtn"
    };

    document.querySelectorAll(".date-shortcut").forEach(button => {
        button.classList.toggle(
            "active",
            button.id === activeIds[mode]
        );
    });

    updateDateLabel();
}


// ======================================================
// NOTIFICATIONS
// ======================================================

function notice(message) {
    const el = $("notice");
    if (!el) return;

    el.textContent = message;
    el.hidden = false;

    clearTimeout(noticeTimer);

    noticeTimer = setTimeout(() => {
        el.hidden = true;
    }, 5000);
}


// ======================================================
// API
// ======================================================

async function api(url, opts = {}) {
    const headers = {
        ...(opts.body instanceof FormData
            ? {}
            : opts.body
                ? { "Content-Type": "application/json" }
                : {}),
        ...(opts.headers || {})
    };

    let response;

    try {
        response = await fetch(url, {
            ...opts,
            headers,
            credentials: "same-origin"
        });
    } catch {
        throw new Error("Cannot connect to the server.");
    }

    let data;

    try {
        data = await response.json();
    } catch {
        data = {};
    }

    if (response.status === 401) {
        me = null;

        if ($("login")) $("login").hidden = false;
        if ($("app")) $("app").hidden = true;

        throw new Error(
            "Your session has expired. Please log in again."
        );
    }

    if (!response.ok) {
        throw new Error(
            data.detail || data.message || "Request failed."
        );
    }

    return data;
}


// ======================================================
// HTML ESCAPING
// ======================================================

function esc(value) {
    return String(value ?? "").replace(
        /[&<>"']/g,
        char => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        })[char]
    );
}

function renderAccountIdentity(user) {
    const who = $("who");
    if (!who || !user) return;
    const role = String(user.role || "staff").toUpperCase();
    const department = String(user.department || "BOTH").toUpperCase();
    who.innerHTML = `
        <span class="who-item who-user"><span class="who-label">USER</span>${esc(user.username)}</span>
        <span class="who-separator" aria-hidden="true">·</span>
        <span class="who-item who-role"><span class="who-label">ROLE</span>${esc(role)}</span>
        <span class="who-separator" aria-hidden="true">·</span>
        <span class="who-item who-department"><span class="who-label">ACCESS</span>${esc(department)}</span>`;
}


// ======================================================
// STATUS HELPERS
// ======================================================

const STATUS_LIST = [
    "Info",
    "Pending",
    "In Progress",
    "Done",
    "Important Issue",
    "Follow Up",
    "Info Received",
    "Important"
];

function statusClass(status) {
    const classes = {
        "Info": "info",
        "Pending": "pending",
        "In Progress": "progress",
        "Done": "done",
        "Important Issue": "important-issue",
        "Follow Up": "followup",
        "Info Received": "info-received",
        "Important": "important"
    };

    return classes[status] || "";
}

function populateStatusFilters() {
    const filter = $("statusFilter");
    if (!filter) return;

    const selected = filter.value;

    filter.innerHTML = `
        <option value="">All statuses</option>
        ${STATUS_LIST.map(status => `
            <option value="${esc(status)}">${esc(status)}</option>
        `).join("")}
    `;

    filter.value = selected;
}


// ======================================================
// INITIALIZE APPLICATION
// ======================================================

async function boot() {
    try {
        me = await api("/api/me");

        if ($("login")) $("login").hidden = true;
        if ($("app")) $("app").hidden = false;

        renderAccountIdentity(me);

        const isAdmin = me.role === "admin";
        if ($("roleLogo")) {
            $("roleLogo").textContent = isAdmin ? "ADMIN" : "STAFF";
            $("roleLogo").classList.toggle("admin-role-logo", isAdmin);
            $("roleLogo").classList.toggle("staff-role-logo", !isAdmin);
            $("roleLogo").setAttribute("aria-label", isAdmin ? "Admin account" : "Staff account");
        }

        if ($("usersBtn")) {
            $("usersBtn").hidden = !isAdmin;
        }

        if ($("recycleBtn")) {
            $("recycleBtn").hidden = !isAdmin;
        }

        if ($("deleteTodayBtn")) {
            $("deleteTodayBtn").hidden = !isAdmin;
        }

        sections = await api("/api/sections");

        if ($("datePick")) $("datePick").value = today();
        if ($("fromDate")) $("fromDate").value = today();
        if ($("toDate")) $("toDate").value = today();

        document.querySelectorAll(".tab").forEach(tab => {
            const allowed =
                isAdmin ||
                me.department === "BOTH" ||
                me.department === tab.dataset.dept;

            tab.hidden = !allowed;
        });

        if (!isAdmin && me.department !== "BOTH") {
            dept = me.department;
        }

        document.querySelectorAll(".tab").forEach(tab => {
            tab.classList.toggle(
                "active",
                tab.dataset.dept === dept
            );
        });

        populateStatusFilters();
        fillSections();

        updateClock();
        updateDateLabel();

        await load();

    } catch (error) {
        if ($("login")) $("login").hidden = false;
        if ($("app")) $("app").hidden = true;

        if (
            $("loginError") &&
            error.message !== "Your session has expired. Please log in again."
        ) {
            $("loginError").textContent = error.message;
        }
    }
}


// ======================================================
// RECORD QUERY
// ======================================================

function buildRecordQuery(includeDeleted = false) {
    const qs = new URLSearchParams();

    qs.set("department", dept);

    if (
        dateMode === "today" ||
        dateMode === "yesterday" ||
        dateMode === "tomorrow" ||
        dateMode === "single"
    ) {
        qs.set(
            "record_date",
            $("datePick")?.value || today()
        );

    } else if (dateMode === "range") {

        if ($("fromDate")?.value) {
            qs.set("from_date", $("fromDate").value);
        }

        if ($("toDate")?.value) {
            qs.set("to_date", $("toDate").value);
        }
    }

    if ($("search")?.value.trim()) {
        qs.set("q", $("search").value.trim());
    }

    if ($("sectionFilter")?.value) {
        qs.set("section", $("sectionFilter").value);
    }

    if ($("statusFilter")?.value) {
        qs.set("status", $("statusFilter").value);
    }

    if (includeDeleted) {
        qs.set("include_deleted", "true");
    }

    return qs;
}


// ======================================================
// LOAD RECORDS
// ======================================================

async function load() {
    try {
        const qs = buildRecordQuery();

        records = await api(
            "/api/records?" + qs.toString()
        );

        render();
        updateDateLabel();

    } catch (error) {
        if (me) notice(error.message);
    }
}


// ======================================================
// DASHBOARD STATISTICS
// ======================================================

function renderStats(sourceRecords = records) {
    const count = status =>
        sourceRecords.filter(record => record.status === status).length;

    const stats = [
        ["Total Records", sourceRecords.length, "total"],
        ["Pending", count("Pending"), "pending"],
        ["In Progress", count("In Progress"), "progress"],
        [
            "Important Issues",
            count("Important Issue") + count("Important"),
            "important"
        ],
        ["Follow Up", count("Follow Up"), "followup"],
        ["Done", count("Done"), "done"]
    ];

    if (!$("stats")) return;

    $("stats").innerHTML = stats.map(item => `
        <div class="stat ${item[2]}">
            <b>${item[1]}</b>
            <span>${item[0]}</span>
        </div>
    `).join("");
}


// ======================================================
// RENDER DASHBOARD
// ======================================================

function getVisibleRecords() {
    let visible = [...records];
    if ($("unresolvedOnly")?.checked) {
        visible = visible.filter(record => record.status !== "Done");
    }
    const sort = $("sortRecords")?.value || "date_desc";
    const statusRank = {
        "Important Issue": 0, "Important": 1, "Pending": 2,
        "Follow Up": 3, "In Progress": 4, "Info": 5,
        "Info Received": 6, "Done": 7
    };
    visible.sort((a, b) => {
        if (sort === "date_asc") return a.record_date.localeCompare(b.record_date) || a.id - b.id;
        if (sort === "account_asc") return (a.account || "").localeCompare(b.account || "");
        if (sort === "account_desc") return (b.account || "").localeCompare(a.account || "");
        if (sort === "status") return (statusRank[a.status] ?? 99) - (statusRank[b.status] ?? 99);
        return b.record_date.localeCompare(a.record_date) || b.id - a.id;
    });
    return visible;
}

function renderSmartInsights(visible) {
    const target = $("smartInsights");
    if (!target) return;
    const open = visible.filter(r => r.status !== "Done").length;
    const important = visible.filter(r => ["Important Issue", "Important"].includes(r.status)).length;
    const followups = visible.filter(r => r.status === "Follow Up").length;
    const missingShift = visible.filter(r => !r.morning && !r.mid && !r.night).length;
    const items = [`${open} unresolved`, `${important} important`, `${followups} follow-ups`, `${missingShift} with no shift update`];
    target.innerHTML = `<span class="insight-label">SMART OVERVIEW</span>${items.map(item => `<span class="insight-chip">${esc(item)}</span>`).join("")}`;
}

function renderSectionQuickNav(visible) {
    const nav = $("sectionQuickNav");
    if (!nav) return;
    const names = (sections[dept] || []).filter(name => !HIDDEN_SECTIONS.has(name));
    const ordered = [...SECTION_ORDER.filter(name => names.includes(name)), ...names.filter(name => !SECTION_ORDER.includes(name))];
    const counts = visible.reduce((map, r) => { map[r.section] = (map[r.section] || 0) + 1; return map; }, {});
    nav.innerHTML = `
        <button type="button" class="section-chip ${!$("sectionFilter")?.value ? "active" : ""}" data-section="">All sections <span>${visible.length}</span></button>
        ${ordered.map(name => `<button type="button" class="section-chip ${$("sectionFilter")?.value === name ? "active" : ""}" data-section="${esc(name)}">${esc(name)} <span>${counts[name] || 0}</span></button>`).join("")}
    `;
    nav.querySelectorAll("[data-section]").forEach(button => {
        button.addEventListener("click", () => {
            if ($("sectionFilter")) $("sectionFilter").value = button.dataset.section;
            load();
        });
    });
}

function getQueueRecords(source) {
    if (queueView === "attention") return source.filter(r => !["Done", "In Progress"].includes(r.status));
    if (queueView === "progress") return source.filter(r => r.status === "In Progress");
    if (queueView === "done") return source.filter(r => r.status === "Done");
    return source;
}

function updateQueueCounts(source) {
    const counts = {
        all: source.length,
        attention: source.filter(r => !["Done", "In Progress"].includes(r.status)).length,
        progress: source.filter(r => r.status === "In Progress").length,
        done: source.filter(r => r.status === "Done").length
    };
    Object.entries({all:"queueAllCount", attention:"queueAttentionCount", progress:"queueProgressCount", done:"queueDoneCount"}).forEach(([key,id]) => {
        if ($(id)) $(id).textContent = counts[key];
    });
    document.querySelectorAll("[data-queue]").forEach(button => button.classList.toggle("active", button.dataset.queue === queueView));
    document.querySelectorAll("[data-record-view]").forEach(button => button.classList.toggle("active", button.dataset.recordView === recordView));
}

function sectionOrder(names) {
    return [...names].sort((a, b) => {
        const ai = SECTION_ORDER.indexOf(a), bi = SECTION_ORDER.indexOf(b);
        if (ai === -1 && bi === -1) return a.localeCompare(b);
        if (ai === -1) return 1;
        if (bi === -1) return -1;
        return ai - bi;
    });
}

function render() {
    const allVisible = getVisibleRecords();
    const visible = getQueueRecords(allVisible);
    renderStats(allVisible);
    renderSmartInsights(allVisible);
    renderSectionQuickNav(allVisible);
    updateQueueCounts(allVisible);

    const bySection = {};
    visible.forEach(record => {
        if (!bySection[record.section]) bySection[record.section] = [];
        bySection[record.section].push(record);
    });

    const byStatus = {};
    const statusOrder = ["Important Issue", "Important", "Pending", "Follow Up", "In Progress", "Info", "Info Received", "Done"];
    visible.forEach(record => {
        const key = record.status || "Other";
        if (!byStatus[key]) byStatus[key] = [];
        byStatus[key].push(record);
    });

    let sectionsHTML = "";
    if (recordView === "status") {
        const statusNames = [...statusOrder.filter(name => byStatus[name]), ...Object.keys(byStatus).filter(name => !statusOrder.includes(name))];
        sectionsHTML = statusNames.map(status => `
            <section class="section-block status-list-block">
                <div class="section-toggle status-list-heading">
                    <span class="status-dot status-dot-${statusClass(status)}"></span>
                    <span class="section-title-wrap"><strong>${esc(status)}</strong><small>${byStatus[status].length} records</small></span>
                    <span class="section-total">${byStatus[status].length}</span>
                </div>
                <div class="section-records">${recordTable(byStatus[status])}</div>
            </section>`).join("");
    } else {
        const names = sectionOrder(Object.keys(bySection));
        sectionsHTML = names.map(section => {
            const isCollapsed = collapsedSections.has(section);
            const sectionRecords = bySection[section];
            const unresolved = sectionRecords.filter(r => r.status !== "Done").length;
            return `
                <section class="section-block ${isCollapsed ? "is-collapsed" : ""}">
                    <button type="button" class="section-toggle" data-toggle-section="${esc(section)}" aria-expanded="${!isCollapsed}">
                        <span class="section-toggle-icon">${isCollapsed ? "+" : "−"}</span>
                        <span class="section-title-wrap"><strong>${esc(section)}</strong><small>${unresolved} unresolved · ${sectionRecords.length} total</small></span>
                        <span class="section-total">${sectionRecords.length}</span>
                    </button>
                    <div class="section-records" ${isCollapsed ? "hidden" : ""}>${recordTable(sectionRecords)}</div>
                </section>`;
        }).join("");
    }

    if ($("records")) {
        $("records").innerHTML = sectionsHTML || `
            <div class="empty-state"><strong>No records in this view</strong>
            Try another status view or adjust your search and filters.</div>`;
        $("records").hidden = recordsHidden;
    }
    if ($("recordCount")) $("recordCount").textContent = `${visible.length} of ${allVisible.length} ${allVisible.length === 1 ? "record" : "records"}`;
    if ($("hideRecordsBtn")) $("hideRecordsBtn").textContent = recordsHidden ? "Show Records" : "Hide Records";
}


// SHIFT METADATA
// ======================================================

function shiftMeta(by, at) {
    if (!by && !at) return "";

    const details = [
        by ? `Updated by ${esc(by)}` : "",
        at ? esc(at) : ""
    ].filter(Boolean).join(" · ");

    return `<small class="shift-meta">${details}</small>`;
}


// ======================================================
// RECORD CARD
// ======================================================

function recordTable(list) {
    return `<div class="record-table-wrap"><table class="record-table">
        <thead><tr><th>Account / Group</th><th>Passdown Date</th><th>Created Date</th><th>Status</th><th>Remark</th><th>Actions</th></tr></thead>
        <tbody>${list.map(recordRow).join("")}</tbody>
    </table></div>`;
}

function formatDateTime(value) {
    if (!value) return "";
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return String(value);
    return parsed.toLocaleString();
}

function formatDateOnly(value) {
    if (!value) return "—";
    const text = String(value);
    const isoDate = text.match(/^\d{4}-\d{2}-\d{2}/);
    if (isoDate) return isoDate[0];
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return text;
    return parsed.toLocaleDateString();
}

function recordRow(r) {
    const id = Number(r.id);
    const isExpanded = expandedRecords.has(id);
    const cls = statusClass(r.status);
    const historyButton = me?.role === "admin"
        ? `<button type="button" onclick="viewRecordHistory(${id})">History</button>` : "";
    const statusTag = `<span class="record-tag status-tag ${cls}">${esc(r.status || "Pending")}</span>`;
    const shiftItems = [
        r.morning ? `<div class="shift-output-item"><b>☀ MORNING</b><p>${esc(r.morning)}</p>${shiftMeta(r.morning_by, r.morning_at)}</div>` : "",
        r.mid ? `<div class="shift-output-item"><b>◷ AFTERNOON</b><p>${esc(r.mid)}</p>${shiftMeta(r.mid_by, r.mid_at)}</div>` : "",
        r.night ? `<div class="shift-output-item"><b>☾ NIGHT</b><p>${esc(r.night)}</p>${shiftMeta(r.night_by, r.night_at)}</div>` : ""
    ].filter(Boolean).join("");
    const details = `
        <div class="table-detail-content">
            <div class="record-date-history">
                <span><b>Created date:</b> ${esc(formatDateOnly(r.created_at))}</span>
                <span><b>Carry-forward date:</b> ${esc(r.record_date || "—")}</span>
                ${r.done_at ? `<span><b>Marked Done:</b> ${esc(formatDateTime(r.done_at))}</span>` : ""}
            </div>
            <div class="record-remark"><span class="detail-label">REMARK / INFORMATION</span><p>${r.remark ? esc(r.remark) : "No remark added."}</p></div>
            ${shiftItems ? `<div class="shift-row compact-shift-output">${shiftItems}</div>` : `<div class="no-shift-update">No shift updates yet.</div>`}
            <div class="record-footer-actions">${historyButton}<button type="button" class="danger-outline" onclick="removeRecord(${id})">Delete record</button></div>
        </div>`;
    return `<tr class="record-table-row ${isExpanded ? "is-open" : ""}" data-record-id="${id}">
        <td class="table-account"><button type="button" class="table-expand" onclick="toggleRecordDetails(${id})" aria-expanded="${isExpanded}" title="${isExpanded ? "Hide" : "Show"} details">${isExpanded ? "−" : "+"}</button><strong>${esc(r.account || "(No account/group)")}</strong><small>${esc(r.section || "")}</small></td>
        <td class="table-date">${esc(r.record_date || "—")}</td>
        <td class="table-date">${esc(formatDateOnly(r.created_at))}</td>
        <td>${statusTag}</td>
        <td class="table-remark-preview">${esc((r.remark || "").replace(/\s+/g, " ").slice(0, 65)) || `<span class="table-muted">No remark</span>`}</td>
        <td><div class="table-actions"><button type="button" class="table-details-btn" onclick="toggleRecordDetails(${id})">${isExpanded ? "Hide" : "Details"}</button>${r.status === "Done" ? `<button type="button" class="quick-reopen" onclick="quickSetRecordStatus(${id}, 'Pending')">Reopen</button>` : `<button type="button" class="quick-complete" onclick="quickSetRecordStatus(${id}, 'Done')">✓ Done</button>`}<button type="button" onclick="editRecord(${id})">Edit</button></div></td>
    </tr>
    <tr class="record-details-row" ${isExpanded ? "" : "hidden"}><td colspan="6">${details}</td></tr>`;
}

window.toggleRecordDetails = id => {
    const key = Number(id);
    if (expandedRecords.has(key)) expandedRecords.delete(key); else expandedRecords.add(key);
    render();
};

window.quickSetRecordStatus = async (id, status) => {
    const record = records.find(item => Number(item.id) === Number(id));
    if (!record || record.status === status) return;
    try {
        await api(`/api/records/${Number(id)}`, {
            method: "PATCH",
            body: JSON.stringify({ status })
        });
        notice(status === "Done" ? "Record marked as completed." : "Record reopened and moved to Pending.");
        await load();
    } catch (error) {
        notice(error.message);
    }
};


// ======================================================
// SECTION DROPDOWNS
// ======================================================

function fillSections() {
    const opts = (sections[dept] || []).filter(section => !HIDDEN_SECTIONS.has(section));

    if ($("sectionFilter")) {
        const selected = $("sectionFilter").value;

        $("sectionFilter").innerHTML = `
            <option value="">All sections</option>

            ${opts.map(section => `
                <option value="${esc(section)}">
                    ${esc(section)}
                </option>
            `).join("")}
        `;

        $("sectionFilter").value = selected;
    }

    if ($("fSection")) {
        const editorOptions = [...opts];
        const existingSection = $("recordId")?.value
            ? records.find(item => Number(item.id) === Number($("recordId").value))?.section
            : "";
        if (existingSection && !editorOptions.includes(existingSection)) editorOptions.push(existingSection);
        $("fSection").innerHTML = editorOptions.map(section => `
            <option value="${esc(section)}">
                ${esc(section)}
            </option>
        `).join("");
    }
}


// ======================================================
// OPEN EDITOR
// ======================================================

function openEditor(record = null) {
    if (!$("editor")) return;

    $("editor").hidden = false;

    $("recordId").value = record?.id || "";

    $("formTitle").textContent =
        record ? "Edit Record" : "Add Record";

    fillSections();

    $("fDate").value =
        record?.record_date ||
        $("datePick")?.value ||
        today();

    $("fSection").value =
        record?.section ||
        sections[dept]?.[0] ||
        "";

    $("fAccount").value = record?.account || "";
    $("fRemark").value = record?.remark || "";
    $("fStatus").value = record?.status || "Pending";

    $("fMorning").value = record?.morning || "";
    $("fMid").value = record?.mid || "";
    $("fNight").value = record?.night || "";

    if ($("morningMeta")) {
        $("morningMeta").textContent = record
            ? [record.morning_by, record.morning_at]
                .filter(Boolean).join(" · ")
            : "";
    }

    if ($("midMeta")) {
        $("midMeta").textContent = record
            ? [record.mid_by, record.mid_at]
                .filter(Boolean).join(" · ")
            : "";
    }

    if ($("nightMeta")) {
        $("nightMeta").textContent = record
            ? [record.night_by, record.night_at]
                .filter(Boolean).join(" · ")
            : "";
    }
}


// ======================================================
// EDIT RECORD
// ======================================================

window.editRecord = id => {
    const record = records.find(
        item => Number(item.id) === Number(id)
    );

    if (record) openEditor(record);
};


// ======================================================
// DELETE ONE RECORD
// ======================================================

window.removeRecord = async id => {
    if (!confirm(
        "Move this record to the recycle bin?\n\n" +
        "You can restore it later or permanently delete it."
    )) {
        return;
    }

    try {
        await api("/api/records/" + id, {
            method: "DELETE"
        });

        notice("Record moved to recycle bin.");

        await load();

    } catch (error) {
        notice(error.message);
    }
};


// ======================================================
// LOGIN
// ======================================================

if ($("loginForm")) {
    $("loginForm").onsubmit = async event => {
        event.preventDefault();

        const formData = new FormData(event.target);

        if ($("loginError")) {
            $("loginError").textContent = "";
        }

        try {
            await api("/api/login", {
                method: "POST",
                body: formData
            });

            await boot();

        } catch (error) {
            if ($("loginError")) {
                $("loginError").textContent = error.message;
            }
        }
    };
}


// ======================================================
// LOGOUT
// ======================================================

if ($("logoutBtn")) {
    $("logoutBtn").onclick = async () => {
        try {
            await api("/api/logout", {
                method: "POST"
            });

            location.reload();

        } catch (error) {
            notice(error.message);
        }
    };
}


// ======================================================
// DARK / LIGHT MODE
// ======================================================

function applyTheme() {
    const theme = localStorage.getItem("pdtheme") || "light";

    document.body.classList.toggle(
        "dark",
        theme === "dark"
    );
}

applyTheme();

if ($("themeBtn")) {
    $("themeBtn").onclick = () => {
        const dark = !document.body.classList.contains("dark");

        document.body.classList.toggle("dark", dark);

        localStorage.setItem(
            "pdtheme",
            dark ? "dark" : "light"
        );
    };
}


// ======================================================
// DEPARTMENT TABS
// ======================================================

document.querySelectorAll(".tab").forEach(button => {
    button.onclick = async () => {
        const selected = button.dataset.dept;

        const allowed =
            me?.role === "admin" ||
            me?.department === "BOTH" ||
            me?.department === selected;

        if (!allowed) {
            notice("You do not have access to this department.");
            return;
        }

        dept = selected;

        document.querySelectorAll(".tab").forEach(tab => {
            tab.classList.toggle("active", tab === button);
        });

        fillSections();

        await load();
    };
});


// ======================================================
// DATE SHORTCUTS
// ======================================================

function selectSingleDate(value, mode) {
    if ($("datePick")) {
        $("datePick").value = value;
    }

    setDateMode(mode);
    load();
}

if ($("yesterdayBtn")) {
    $("yesterdayBtn").onclick = () => {
        selectSingleDate(shiftDate(today(), -1), "yesterday");
    };
}

if ($("todayBtn")) {
    $("todayBtn").onclick = () => {
        selectSingleDate(today(), "today");
    };
}

if ($("tomorrowBtn")) {
    $("tomorrowBtn").onclick = () => {
        selectSingleDate(shiftDate(today(), 1), "tomorrow");
    };
}

if ($("allDatesBtn")) {
    $("allDatesBtn").onclick = () => {
        setDateMode("all");
        load();
    };
}

if ($("datePick")) {
    $("datePick").onchange = () => {
        setDateMode("single");
        load();
    };
}


// ======================================================
// DATE RANGE
// ======================================================

if ($("rangeSearchBtn")) {
    $("rangeSearchBtn").onclick = () => {
        const from = $("fromDate")?.value;
        const to = $("toDate")?.value;

        if (!from || !to) {
            notice("Please select both start and end dates.");
            return;
        }

        if (from > to) {
            notice("The start date cannot be after the end date.");
            return;
        }

        setDateMode("range");
        load();
    };
}

if ($("clearDateBtn")) {
    $("clearDateBtn").onclick = () => {
        if ($("datePick")) $("datePick").value = today();
        if ($("fromDate")) $("fromDate").value = today();
        if ($("toDate")) $("toDate").value = today();

        selectSingleDate(today(), "today");
    };
}


// ======================================================
// SEARCH AND FILTERS
// ======================================================

if ($("searchBtn")) {
    $("searchBtn").onclick = load;
}

if ($("sectionFilter")) {
    $("sectionFilter").onchange = load;
}

if ($("statusFilter")) {
    $("statusFilter").onchange = load;
}

if ($("unresolvedOnly")) $("unresolvedOnly").onchange = render;
if ($("sortRecords")) $("sortRecords").onchange = render;


if ($("search")) {
    $("search").onkeydown = event => {
        if (event.key === "Enter") load();
    };
}

if ($("resetSearchBtn")) {
    $("resetSearchBtn").onclick = () => {
        if ($("search")) $("search").value = "";
        if ($("sectionFilter")) $("sectionFilter").value = "";
        if ($("statusFilter")) $("statusFilter").value = "";

        load();
    };
}


// ======================================================
// HIDE / SHOW PASSDOWN RECORDS
// ======================================================

if ($("hideRecordsBtn")) {
    $("hideRecordsBtn").onclick = () => {
        recordsHidden = !recordsHidden;

        if ($("records")) {
            $("records").hidden = recordsHidden;
        }

        $("hideRecordsBtn").textContent =
            recordsHidden ? "Show Records" : "Hide Records";
    };
}


// PASSDOWN CONTROL CENTER: category/status views and collapsible sections

document.querySelectorAll("[data-record-view]").forEach(button => {
    button.addEventListener("click", () => {
        recordView = button.dataset.recordView;
        render();
    });
});
document.querySelectorAll("[data-queue]").forEach(button => {
    button.addEventListener("click", () => {
        queueView = button.dataset.queue;
        render();
    });
});
if ($("collapseAllSections")) $("collapseAllSections").onclick = () => {
    getVisibleRecords().forEach(record => collapsedSections.add(record.section));
    render();
};
if ($("expandAllSections")) $("expandAllSections").onclick = () => {
    collapsedSections.clear();
    render();
};
if ($("records")) $("records").addEventListener("click", event => {
    const toggle = event.target.closest("[data-toggle-section]");
    if (!toggle) return;
    const name = toggle.dataset.toggleSection;
    if (collapsedSections.has(name)) collapsedSections.delete(name); else collapsedSections.add(name);
    render();
});


// ======================================================
// ADD / EDIT RECORD MODAL
// ======================================================

if ($("addBtn")) {
    $("addBtn").onclick = () => openEditor();
}

function closeEditor() {
    if ($("editor")) $("editor").hidden = true;
}

if ($("closeEditor")) {
    $("closeEditor").onclick = closeEditor;
}

if ($("cancelEdit")) {
    $("cancelEdit").onclick = closeEditor;
}


// ======================================================
// SAVE RECORD
// ======================================================

if ($("recordForm")) {
    $("recordForm").onsubmit = async event => {
        event.preventDefault();

        const id = $("recordId").value;

        const data = {
            department: dept,
            record_date: $("fDate")?.value || today(),
            section: $("fSection").value,
            account: $("fAccount").value,
            remark: $("fRemark").value,
            status: $("fStatus").value,
            morning: $("fMorning").value,
            mid: $("fMid").value,
            night: $("fNight").value
        };

        try {
            await api(
                id
                    ? "/api/records/" + id
                    : "/api/records",
                {
                    method: id ? "PATCH" : "POST",
                    body: JSON.stringify(data)
                }
            );

            closeEditor();

            notice(
                id
                    ? "Record updated successfully."
                    : "New record added successfully."
            );

            await load();

        } catch (error) {
            notice(error.message);
        }
    };
}


// ======================================================
// CARRY FORWARD
// ======================================================

if ($("carryBtn")) {
    $("carryBtn").onclick = async () => {
        const from = $("fromDate")?.value;
        const to = $("toDate")?.value;

        if (!from || !to) {
            notice("Please select both From Date and To Date.");
            return;
        }

        if (to <= from) {
            notice("The To Date must be after the From Date.");
            return;
        }

        const confirmed = confirm(
            `Carry Forward unresolved ${dept} records?\n\n` +
            `From Date: ${from}\n` +
            `To Date: ${to}\n\n` +
            `Completed records will not be copied.\n` +
            `Existing target records will remain unchanged.`
        );

        if (!confirmed) return;

        try {
            const result = await api("/api/carry-forward", {
                method: "POST",
                body: JSON.stringify({
                    department: dept,
                    from_date: from,
                    to_date: to
                })
            });

            notice(
                `${result.copied ?? 0} records copied successfully. ` +
                `${result.skipped ?? 0} records already copied or skipped.`
            );

            setDateMode("range");
            await load();

        } catch (error) {
            notice(error.message);
        }
    };
}


// ======================================================
// EXCEL EXPORT
// ======================================================

if ($("exportBtn")) {
    $("exportBtn").onclick = () => {
        const qs = new URLSearchParams();

        qs.set("department", dept);

        if (dateMode === "range") {
            if ($("fromDate")?.value) {
                qs.set("from_date", $("fromDate").value);
            }

            if ($("toDate")?.value) {
                qs.set("to_date", $("toDate").value);
            }

        } else if (dateMode !== "all") {
            const selectedDate = $("datePick")?.value || today();

            qs.set("from_date", selectedDate);
            qs.set("to_date", selectedDate);
        }

        location.href = "/api/export?" + qs.toString();
    };
}


// ======================================================
// EXCEL IMPORT
// ======================================================

if ($("importFile")) {
    $("importFile").onchange = async event => {
        const file = event.target.files[0];

        if (!file) return;

        const formData = new FormData();

        formData.append("file", file);
        formData.append("department", dept);
        formData.append(
            "record_date",
            $("datePick")?.value || today()
        );

        try {
            const result = await api("/api/import", {
                method: "POST",
                body: formData
            });

            notice(
                `Excel import completed. ` +
                `New: ${result.inserted ?? result.imported ?? 0}. ` +
                `Updated: ${result.updated ?? 0}. ` +
                `Restored: ${result.restored ?? 0}. ` +
                `Unchanged: ${result.unchanged ?? 0}. ` +
                `Skipped: ${result.skipped ?? 0}.` +
                (result.errors?.length ? ` First issue: Row ${result.errors[0].row} — ${result.errors[0].reason}` : "")
            );

            await load();

        } catch (error) {
            notice(error.message);
        }

        event.target.value = "";
    };
}


// ======================================================
// DELETE TODAY'S PASSDOWN
// Admin only. Moves today's selected-department records
// to the recycle bin. It does not permanently delete them.
// ======================================================

if ($("deleteTodayBtn")) {
    $("deleteTodayBtn").onclick = async () => {
        if (me?.role !== "admin") {
            notice("Only administrators can delete today's passdown.");
            return;
        }

        const currentDate = today();

        const confirmed = confirm(
            `WARNING: Delete today's ${dept} passdown?\n\n` +
            `Date: ${currentDate}\n\n` +
            `All active ${dept} records for today will be moved ` +
            `to the recycle bin.\n\n` +
            `Historical dates and the other department will not be affected.\n\n` +
            `Continue?`
        );

        if (!confirmed) return;

        try {
            const result = await api("/api/records/delete-date", {
                method: "POST",
                body: JSON.stringify({
                    department: dept,
                    record_date: currentDate
                })
            });

            notice(
                `${result.deleted ?? 0} records moved to the recycle bin.`
            );

            setDateMode("today");

            if ($("datePick")) {
                $("datePick").value = currentDate;
            }

            await load();

            if ($("recyclePanel") && !$("recyclePanel").hidden) {
                await loadRecycleBin();
            }

        } catch (error) {
            notice(error.message);
        }
    };
}


// ======================================================
// RECYCLE BIN OPEN / CLOSE
// ======================================================

if ($("recycleBtn")) {
    $("recycleBtn").onclick = async () => {
        if (me?.role !== "admin") {
            notice("Only administrators can access the recycle bin.");
            return;
        }

        $("recyclePanel").hidden = !$("recyclePanel").hidden;

        if (!$("recyclePanel").hidden) {
            $("usersPanel").hidden = true;
            $("auditPanel").hidden = true;

            await loadRecycleBin();

            $("recyclePanel").scrollIntoView({
                behavior: "smooth",
                block: "start"
            });
        }
    };
}

if ($("closeRecycle")) {
    $("closeRecycle").onclick = () => {
        $("recyclePanel").hidden = true;
    };
}


// ======================================================
// LOAD RECYCLE BIN
// ======================================================

async function loadRecycleBin() {
    try {
        const qs = new URLSearchParams({
            department: dept,
            include_deleted: "true"
        });

        const all = await api(
            "/api/records?" + qs.toString()
        );

        const deleted = all.filter(record =>
            record.deleted === 1 ||
            record.deleted === true
        );

        if (!$("recycleList")) return;

        $("recycleList").innerHTML = deleted.length
            ? deleted.map(record => `
                <div class="record recycle-record">

                    <div class="record-top">

                        <div>
                            <h3>
                                ${esc(record.account || "(No account)")}
                            </h3>

                            <div class="meta">
                                ${esc(record.section)}
                                · ${esc(record.record_date)}
                            </div>
                        </div>

                        <span class="pill ${statusClass(record.status)}">
                            ${esc(record.status)}
                        </span>

                    </div>

                    <p>${esc(record.remark)}</p>

                    <div class="deleted-information">
                        <b>Deletion information</b>

                        <span>
                            Deleted by:
                            ${esc(record.deleted_by_name || "Unknown")}
                        </span>

                        <span>
                            Deleted at:
                            ${esc(record.deleted_at || "Not available")}
                        </span>
                    </div>

                    <div class="record-actions">

                        <button
                            type="button"
                            onclick="restoreRecord(${Number(record.id)})"
                        >
                            Restore
                        </button>

                        <button
                            type="button"
                            class="danger-button"
                            onclick="permanentlyDeleteRecord(${Number(record.id)})"
                        >
                            Delete Permanently
                        </button>

                    </div>

                </div>
            `).join("")
            : `
                <div class="empty-state">
                    <strong>Recycle bin is empty</strong>
                    No deleted records were found for ${esc(dept)}.
                </div>
            `;

    } catch (error) {
        notice(error.message);
    }
}


// ======================================================
// RESTORE RECORD
// ======================================================

window.restoreRecord = async id => {
    if (!confirm("Restore this record?")) return;

    try {
        await api(`/api/records/${id}/restore`, {
            method: "POST"
        });

        notice("Record restored successfully.");

        await loadRecycleBin();
        await load();

    } catch (error) {
        notice(error.message);
    }
};


// ======================================================
// PERMANENTLY DELETE ONE RECORD
// ======================================================

window.permanentlyDeleteRecord = async id => {
    if (me?.role !== "admin") {
        notice("Only administrators can permanently delete records.");
        return;
    }

    const confirmed = confirm(
        "Permanently delete this record?\n\n" +
        "This action cannot be undone."
    );

    if (!confirmed) return;

    try {
        await api(`/api/records/${id}/permanent`, {
            method: "DELETE"
        });

        notice("Record permanently deleted.");

        await loadRecycleBin();
        await load();

    } catch (error) {
        notice(error.message);
    }
};


// ======================================================
// EMPTY RECYCLE BIN
// ======================================================

if ($("emptyRecycleBtn")) {
    $("emptyRecycleBtn").onclick = async () => {
        if (me?.role !== "admin") {
            notice("Only administrators can empty the recycle bin.");
            return;
        }

        const confirmed = confirm(
            `Permanently delete all deleted ${dept} records?\n\n` +
            `This cannot be undone.`
        );

        if (!confirmed) return;

        try {
            const qs = new URLSearchParams({
                department: dept
            });

            const result = await api(
                "/api/recycle-bin?" + qs.toString(),
                {
                    method: "DELETE"
                }
            );

            notice(
                `${result.deleted ?? 0} deleted records permanently removed.`
            );

            await loadRecycleBin();
            await load();

        } catch (error) {
            notice(error.message);
        }
    };
}


// ======================================================
// RECORD ACTIVITY HISTORY
// ======================================================

window.viewRecordHistory = async id => {
    if (me?.role !== "admin") {
        notice("Only administrators can view activity history.");
        return;
    }

    try {
        const qs = new URLSearchParams({
            record_id: String(id)
        });

        const history = await api(
            "/api/audit?" + qs.toString()
        );

        $("auditPanel").hidden = false;
        $("recyclePanel").hidden = true;
        $("usersPanel").hidden = true;

        $("auditList").innerHTML = history.length
            ? history.map(item => {
                let before = {}, after = {};
                try { before = item.old_values ? JSON.parse(item.old_values) : {}; } catch {}
                try { after = item.new_values ? JSON.parse(item.new_values) : {}; } catch {}
                const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])];
                const changes = fields.filter(key => String(before[key] ?? "") !== String(after[key] ?? ""));
                const labels = {record_date:"Passdown date",section:"Section",account:"Account / Group",remark:"Remark",status:"Status",morning:"Morning shift",mid:"Afternoon shift",night:"Night shift"};
                return `<div class="audit-item">
                    <div class="audit-item-top"><strong>${esc(item.action)}</strong><span class="meta">${esc(item.happened_at)}</span></div>
                    <div class="audit-details">${esc(item.details)}</div>
                    <div class="audit-userline">Updated by <b>${esc(item.username || "Unknown")}</b></div>
                    ${changes.length ? `<div class="audit-diff">${changes.map(key => `
                        <div class="audit-diff-row"><b>${esc(labels[key] || key)}</b>
                        <div class="audit-before">${esc(before[key] || "—")}</div>
                        <div class="audit-after">${esc(after[key] || "—")}</div></div>`).join("")}</div>` : ""}
                </div>`;
            }).join("")
            : `
                <div class="empty-state">
                    No activity history found for this record.
                </div>
            `;

        $("auditPanel").scrollIntoView({
            behavior: "smooth",
            block: "start"
        });

    } catch (error) {
        notice(error.message);
    }
};

if ($("closeAudit")) {
    $("closeAudit").onclick = () => {
        $("auditPanel").hidden = true;
    };
}


// ======================================================
// STAFF MANAGEMENT PANEL
// ======================================================

if ($("usersBtn")) {
    $("usersBtn").onclick = async () => {
        if (me?.role !== "admin") return;

        $("usersPanel").hidden = !$("usersPanel").hidden;

        if (!$("usersPanel").hidden) {
            $("recyclePanel").hidden = true;
            $("auditPanel").hidden = true;

            await loadUsers();

            $("usersPanel").scrollIntoView({
                behavior: "smooth",
                block: "start"
            });
        }
    };
}


// ======================================================
// LOAD STAFF
// ======================================================

async function loadUsers() {
    try {
        const users = await api("/api/users");

        if (!$("userList")) return;

        $("userList").innerHTML = users.length
            ? users.map(user => `
                <div class="record user-record">

                    <div class="record-top">

                        <div>
                            <h3>${esc(user.username)}</h3>

                            <div class="meta">
                                Staff ID: ${Number(user.id)}
                                · ${esc(user.role)}
                                · ${esc(user.department)}
                            </div>

                            <div class="meta">
                                Created:
                                ${esc(user.created_at || "")}
                            </div>
                        </div>

                        <span class="pill ${user.active ? "done" : "pending"}">
                            ${user.active ? "Active" : "Disabled"}
                        </span>

                    </div>

                    <div class="record-actions">

                        <button
                            type="button"
                            onclick="editUser(${Number(user.id)})"
                        >
                            Edit Account
                        </button>

                        <button
                            type="button"
                            onclick="resetUserPassword(${Number(user.id)})"
                        >
                            Reset Password
                        </button>

                        <button
                            type="button"
                            onclick="toggleUser(${Number(user.id)}, ${user.active ? "false" : "true"})"
                        >
                            ${user.active ? "Disable" : "Activate"}
                        </button>
                        <button
                            type="button"
                            class="danger-outline"
                            onclick="permanentlyDeleteUser(${Number(user.id)})"
                        >
                            Delete Permanently
                        </button>

                    </div>

                </div>
            `).join("")
            : `
                <div class="empty-state">
                    <strong>No staff accounts found</strong>
                </div>
            `;

    } catch (error) {
        notice(error.message);
    }
}


// ======================================================
// EDIT STAFF ACCOUNT
// ======================================================

window.editUser = async id => {
    if (me?.role !== "admin") return;
    try {
        const users = await api("/api/users");
        const user = users.find(item => Number(item.id) === Number(id));
        if (!user) { notice("Staff account not found."); return; }
        $("staffEditId").value = user.id;
        $("staffEditUsername").value = user.username || "";
        $("staffEditRole").value = user.role || "staff";
        $("staffEditDepartment").value = user.department || "BOTH";
        $("staffEditor").hidden = false;
        $("staffEditUsername").focus();
    } catch (error) { notice(error.message); }
};

const closeStaffEditor = () => { if ($("staffEditor")) $("staffEditor").hidden = true; };
["closeStaffEditor", "cancelStaffEdit"].forEach(id => {
    if ($(id)) $(id).addEventListener("click", closeStaffEditor);
});
if ($("staffEditor")) {
    $("staffEditor").addEventListener("click", event => {
        if (event.target === $("staffEditor")) closeStaffEditor();
    });
}
if ($("staffEditForm")) {
    $("staffEditForm").onsubmit = async event => {
        event.preventDefault();
        const id = Number($("staffEditId").value);
        const username = $("staffEditUsername").value.trim();
        const role = $("staffEditRole").value;
        const department = $("staffEditDepartment").value;
        if (username.length < 3) { notice("Username must contain at least 3 characters."); return; }
        try {
            const allUsers = await api("/api/users");
            const duplicate = allUsers.find(u => Number(u.id) !== id && String(u.username).toLowerCase() === username.toLowerCase());
            if (duplicate) { notice("That username is already in use."); return; }
            await api(`/api/users/${id}`, { method: "PATCH", body: JSON.stringify({ username, role, department }) });
            if (Number(id) === Number(me.id)) {
                me = await api("/api/me");
                renderAccountIdentity(me);
            }
            closeStaffEditor();
            notice("Staff account updated successfully.");
            await loadUsers();
        } catch (error) { notice(error.message); }
    };
}

window.permanentlyDeleteUser = async id => {
    if (me?.role !== "admin") return;
    const target = (await api("/api/users")).find(item => Number(item.id) === Number(id));
    if (!target) return notice("Staff account not found.");
    if (!confirm(`Permanently delete staff account "${target.username}"?\n\nThis removes the login account only. Existing passdown records and audit history will be preserved.`)) return;
    try {
        await api(`/api/users/${Number(id)}`, { method: "DELETE" });
        notice(`Staff account "${target.username}" permanently deleted. Existing passdown data was preserved.`);
        await loadUsers();
    } catch (error) {
        notice(error.message);
    }
};


// ======================================================
// RESET STAFF PASSWORD
// ======================================================

window.resetUserPassword = async id => {
    if (me?.role !== "admin") return;

    const password = prompt(
        "Enter the new password (minimum 10 characters):"
    );

    if (password === null) return;

    if (password.length < 10) {
        notice("Password must contain at least 10 characters.");
        return;
    }

    const confirmed = confirm(
        "Reset this staff member's password?"
    );

    if (!confirmed) return;

    try {
        await api(`/api/users/${id}/reset-password`, {
            method: "POST",
            body: JSON.stringify({ password })
        });

        notice("Staff password changed successfully.");

    } catch (error) {
        notice(error.message);
    }
};


// ======================================================
// ACTIVATE / DEACTIVATE STAFF
// ======================================================

window.toggleUser = async (id, active) => {
    if (me?.role !== "admin") return;

    const action = active ? "activate" : "disable";

    if (!confirm(
        `Are you sure you want to ${action} this account?`
    )) {
        return;
    }

    try {
        await api(`/api/users/${id}`, {
            method: "PATCH",
            body: JSON.stringify({ active })
        });

        notice(`Staff account ${action}d successfully.`);

        await loadUsers();

    } catch (error) {
        notice(error.message);
    }
};


// ======================================================
// CREATE STAFF ACCOUNT
// ======================================================

if ($("userForm")) {
    $("userForm").onsubmit = async event => {
        event.preventDefault();

        const data = Object.fromEntries(
            new FormData(event.target)
        );

        // Check existing usernames before sending the create request so the
        // admin gets a clear message instead of an unexplained 409 response.
        const cleanUsername = String(data.username || "").trim();
        data.username = cleanUsername;

        if (cleanUsername.length < 3) {
            notice("Username must contain at least 3 characters.");
            return;
        }

        try {
            const existingUsers = await api("/api/users");
            const duplicate = existingUsers.find(item =>
                String(item.username || "").trim().toLowerCase() === cleanUsername.toLowerCase()
            );

            if (duplicate) {
                notice(`Username '${duplicate.username}' already exists (${duplicate.active ? "Active" : "Disabled"} ${duplicate.department} account). Use another username or edit the existing account.`);
                return;
            }

            await api("/api/users", {
                method: "POST",
                body: JSON.stringify(data)
            });

            event.target.reset();
            notice(`Staff account '${cleanUsername}' created successfully.`);
            await loadUsers();

        } catch (error) {
            notice(error.message || "Could not create the staff account. Please check the username and try again.");
        }
    };
}


// ======================================================
// START APPLICATION
// ======================================================

updateClock();

setInterval(updateClock, 1000);

boot();