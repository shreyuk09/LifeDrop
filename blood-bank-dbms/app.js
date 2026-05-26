/* =========================================================
   LifeDrop — Blood Bank Management System
   Frontend: fetches from PHP/MySQL backend (api.php)
========================================================= */

const API = "/api";

const ROLE_LABELS = {
  admin: "Administrator",
  staff: "Blood Bank Staff",
  doctor: "Doctor / Hospital",
  donor: "Donor"
};

const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

// ----------------- API HELPER -----------------
async function api(action, opts = {}) {
  const url = `${API}?action=${action}${opts.params ? "&" + new URLSearchParams(opts.params) : ""}`;
  const headers = { "Content-Type": "application/json" };
  // Send current user so backend audit triggers know who made the change
  if (currentUser?.username) headers["X-Username"] = currentUser.username;
  const init = { method: opts.method || "GET", headers };
  if (opts.body) init.body = JSON.stringify(opts.body);
  try {
    const res = await fetch(url, init);
    if (!res.ok && res.status !== 401) {
      const t = await res.text();
      throw new Error(t || "Request failed");
    }
    return await res.json();
  } catch (err) {
    toast("Server error: " + err.message + " — make sure the Python server (server.py) is running", "error");
    throw err;
  }
}

// ----------------- AUTH -----------------
let currentUser = null;

document.getElementById("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  const role = document.getElementById("loginRole").value;
  const username = document.getElementById("loginUser").value.trim();
  const password = document.getElementById("loginPass").value;
  const err = document.getElementById("loginError");

  try {
    const res = await api("login", { method: "POST", body: { username, password, role } });
    if (!res.ok) { err.textContent = res.error || "Login failed"; return; }
    currentUser = res.user;
    err.textContent = "";
    showApp();
  } catch (e) {
    err.textContent = "Connection error. Start the server with: python3 server.py";
  }
});

// ----------------- REGISTER -----------------
function showRegister() {
  document.getElementById("loginCard").classList.add("hidden");
  document.getElementById("registerCard").classList.remove("hidden");
}

function showLogin() {
  document.getElementById("registerCard").classList.add("hidden");
  document.getElementById("loginCard").classList.remove("hidden");
}

document.getElementById("registerForm").addEventListener("submit", async e => {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  const err = document.getElementById("registerError");
  try {
    const res = await api("register", { method: "POST", body: fd });
    if (!res.ok) { err.textContent = res.error || "Registration failed"; return; }
    err.textContent = "";
    toast(`Account created! Your Donor ID: ${res.donor_id}. Please sign in.`, "success");
    e.target.reset();
    // Pre-fill login form
    setTimeout(() => {
      showLogin();
      document.getElementById("loginRole").value = "donor";
      document.getElementById("loginUser").value = fd.username;
      document.getElementById("loginPass").focus();
    }, 800);
  } catch (e) {
    err.textContent = "Server error. Is server.py running?";
  }
});

document.getElementById("logoutBtn").addEventListener("click", () => {
  currentUser = null;
  document.getElementById("appScreen").classList.add("hidden");
  document.getElementById("loginScreen").classList.remove("hidden");
  document.getElementById("loginForm").reset();
});

async function showApp() {
  document.getElementById("loginScreen").classList.add("hidden");
  document.getElementById("appScreen").classList.remove("hidden");
  document.getElementById("userName").textContent = currentUser.full_name;
  document.getElementById("userRole").textContent = ROLE_LABELS[currentUser.role];
  document.getElementById("userAvatar").textContent = currentUser.full_name[0].toUpperCase();
  document.getElementById("badgeRole").textContent = ROLE_LABELS[currentUser.role];
  document.getElementById("dateNow").textContent = new Date().toDateString();

  // If user is a donor, fetch their donor profile for scheduling/self-service
  if (currentUser.role === "donor") {
    try {
      const profile = await api("donors.myProfile", { params: { username: currentUser.username } });
      currentUser.donor_id = profile.donor_id || null;
      currentUser.profile = profile || null;
    } catch { currentUser.donor_id = null; }
  }

  applyRolePermissions();
  navigate("dashboard");
}

function applyRolePermissions() {
  const map = {
    admin:  ["dashboard","donors","inventory","donations","requests","hospitals","search","reports","notifications","emergency","compatibility","account"],
    staff:  ["dashboard","donors","inventory","donations","requests","hospitals","search","reports","notifications","emergency","compatibility","account"],
    doctor: ["dashboard","inventory","requests","search","emergency","compatibility","notifications","account"],
    donor:  ["dashboard","donations","notifications","compatibility","account"]
  };
  const allowed = map[currentUser.role];
  document.querySelectorAll(".nav-item").forEach(item => {
    item.style.display = allowed.includes(item.dataset.page) ? "" : "none";
  });
}

// ----------------- NAVIGATION -----------------
document.getElementById("navMenu").addEventListener("click", e => {
  const item = e.target.closest(".nav-item");
  if (!item) return;
  navigate(item.dataset.page);
});

const pageTitles = {
  dashboard: "Dashboard", donors: "Donor Management", inventory: "Blood Inventory",
  donations: "Blood Donations", requests: "Blood Requests & Issue", hospitals: "Hospital Management",
  search: "Search & Filter", reports: "Reports & Analytics", notifications: "Notifications",
  emergency: "Emergency Blood Availability", account: "Account Settings",
  compatibility: "Blood Compatibility Matrix"
};

function navigate(page) {
  document.querySelectorAll(".nav-item").forEach(i => i.classList.remove("active"));
  document.querySelector(`.nav-item[data-page="${page}"]`)?.classList.add("active");
  document.getElementById("pageTitle").textContent = pageTitles[page] || page;
  renderPage(page);
}

async function renderPage(page) {
  const area = document.getElementById("pageArea");
  area.innerHTML = `<p class="empty-state">Loading...</p>`;
  switch (page) {
    case "dashboard":     return renderDashboard();
    case "donors":        return renderDonors();
    case "inventory":     return renderInventory();
    case "donations":     return renderDonations();
    case "requests":      return renderRequests();
    case "hospitals":     return renderHospitals();
    case "search":        area.innerHTML = renderSearchUI(); break;
    case "reports":       return renderReports();
    case "notifications": return renderNotifications();
    case "emergency":     area.innerHTML = renderEmergencyUI(); break;
    case "compatibility": return renderCompatibility();
    case "account":       area.innerHTML = renderAccount(); break;
  }
}

// ========== DASHBOARD ==========
async function renderDashboard() {
  const d = await api("dashboard");
  const stockMap = {};
  BLOOD_GROUPS.forEach(g => stockMap[g] = 0);
  d.stock.forEach(s => stockMap[s.blood_group] = Number(s.total_units));

  document.getElementById("pageArea").innerHTML = `
    <div class="stats-grid">
      <div class="stat-card clickable" onclick="navigate('donors')" title="View all donors">
        <div><div class="label">Total Donors</div><div class="value">${d.totalDonors}</div></div>
        <div class="icon">👥</div>
      </div>
      <div class="stat-card clickable" onclick="navigate('inventory')" title="View blood inventory">
        <div><div class="label">Blood Units</div><div class="value">${d.totalUnits}</div></div>
        <div class="icon">🧪</div>
      </div>
      <div class="stat-card clickable" onclick="navigate('requests')" title="View pending requests">
        <div><div class="label">Pending Requests</div><div class="value">${d.pending}</div></div>
        <div class="icon">📋</div>
      </div>
      <div class="stat-card clickable" onclick="navigate('emergency')" title="View emergency cases">
        <div><div class="label">Emergency Cases</div><div class="value">${d.emergency}</div></div>
        <div class="icon">🚨</div>
      </div>
    </div>

    ${d.low.length > 0 ? `<div class="alert alert-warning" onclick="navigate('inventory')" style="cursor:pointer;">⚠️ <strong>Low Stock Alert:</strong> ${d.low.map(l => `${l.blood_group} (${l.units} units)`).join(", ")}</div>` : ""}

    <div class="section-card">
      <h3>Blood Stock by Group <small style="color:var(--text-muted);font-weight:normal;font-size:12px;">(click any group)</small></h3>
      <div class="blood-grid">
        ${BLOOD_GROUPS.map(g => `<div class="blood-tile clickable" onclick="navigateInventoryForGroup('${g}')"><div class="group">${g}</div><div class="units">${stockMap[g]} units</div></div>`).join("")}
      </div>
    </div>

    <div class="section-card">
      <h3>Recent Requests <small style="color:var(--text-muted);font-weight:normal;font-size:12px;">(click a row to manage)</small></h3>
      <div class="table-wrap"><table>
        <thead><tr><th>ID</th><th>Hospital</th><th>Blood</th><th>Units</th><th>Priority</th><th>Status</th></tr></thead>
        <tbody>
          ${d.recent.map(r => `<tr class="clickable-row" onclick="navigate('requests')">
            <td>${r.request_id}</td><td>${r.hospital_name}</td>
            <td><span class="badge badge-blood">${r.blood_group}</span></td>
            <td>${r.units}</td>
            <td>${r.priority === "Emergency" ? `<span class="badge badge-emergency">${r.priority}</span>` : r.priority}</td>
            <td><span class="badge badge-${r.status.toLowerCase()}">${r.status}</span></td>
          </tr>`).join("") || `<tr><td colspan="6" class="empty-state">No requests</td></tr>`}
        </tbody>
      </table></div>
    </div>
  `;
}

function navigateInventoryForGroup(group) {
  navigate("inventory");
  // small delay so the page renders before scrolling/highlighting
  setTimeout(() => toast(`Showing inventory — filter by ${group} if needed`, "info"), 100);
}

// ========== DONORS ==========
async function renderDonors() {
  const donors = await api("donors.list");
  document.getElementById("pageArea").innerHTML = `
    <div class="section-card">
      <h3>All Donors ${canEdit() ? `<button class="btn btn-add" onclick="openDonorForm()">+ Add Donor</button>` : ""}</h3>
      <div class="toolbar">
        <input type="text" id="donorSearch" placeholder="Search by name, city..." oninput="filterDonors()" />
        <select id="donorGroupFilter" onchange="filterDonors()">
          <option value="">All Blood Groups</option>
          ${BLOOD_GROUPS.map(g => `<option>${g}</option>`).join("")}
        </select>
      </div>
      <div class="table-wrap"><table id="donorTable">${donorTableRows(donors)}</table></div>
    </div>
  `;
}

function donorTableRows(list) {
  return `
    <thead><tr><th>ID</th><th>Name</th><th>Age</th><th>Gender</th><th>Group</th><th>Phone</th><th>City</th><th>Last Donation</th><th>Eligibility</th>${canEdit() ? "<th>Actions</th>" : ""}</tr></thead>
    <tbody>
      ${list.map(d => {
        const elig = isEligible(d.last_donation);
        return `<tr>
          <td>${d.donor_id}</td><td>${d.name}</td><td>${d.age}</td><td>${d.gender}</td>
          <td><span class="badge badge-blood">${d.blood_group}</span></td>
          <td>${d.phone}</td><td>${d.city||"-"}</td><td>${d.last_donation || "-"}</td>
          <td><span class="badge ${elig.ok ? "badge-eligible" : "badge-ineligible"}">${elig.ok ? "Eligible" : `Wait ${elig.days}d`}</span></td>
          ${canEdit() ? `<td>
            <button class="btn btn-edit btn-sm" onclick='openDonorForm(${JSON.stringify(d.donor_id)})'>Edit</button>
            <button class="btn btn-delete btn-sm" onclick='deleteDonor(${JSON.stringify(d.donor_id)})'>Delete</button>
          </td>` : ""}
        </tr>`;
      }).join("") || `<tr><td colspan="10" class="empty-state">No donors</td></tr>`}
    </tbody>`;
}

async function filterDonors() {
  const q = document.getElementById("donorSearch").value;
  const g = document.getElementById("donorGroupFilter").value;
  const list = await api("donors.list", { params: { q, group: g } });
  document.getElementById("donorTable").innerHTML = donorTableRows(list);
}

function isEligible(lastDate) {
  if (!lastDate) return { ok: true, days: 0 };
  const last = new Date(lastDate);
  const next = new Date(last); next.setDate(next.getDate() + 90);
  const diff = Math.ceil((next - new Date()) / (1000 * 60 * 60 * 24));
  return { ok: diff <= 0, days: Math.max(0, diff) };
}

async function openDonorForm(id) {
  let d = {};
  if (id) {
    const list = await api("donors.list");
    d = list.find(x => x.donor_id === id) || {};
  }
  showModal(id ? "Edit Donor" : "Add Donor", `
    <form onsubmit="saveDonor(event, '${id || ""}')">
      <div class="form-grid">
        <div class="form-group"><label>Name</label><input name="name" value="${d.name||""}" required /></div>
        <div class="form-group"><label>Age</label><input name="age" type="number" min="18" max="65" value="${d.age||""}" required /></div>
        <div class="form-group"><label>Gender</label>
          <select name="gender" required>
            <option value="">Select</option>
            <option ${d.gender==="Male"?"selected":""}>Male</option>
            <option ${d.gender==="Female"?"selected":""}>Female</option>
            <option ${d.gender==="Other"?"selected":""}>Other</option>
          </select>
        </div>
        <div class="form-group"><label>Blood Group</label>
          <select name="blood_group" required>
            <option value="">Select</option>
            ${BLOOD_GROUPS.map(g => `<option ${d.blood_group===g?"selected":""}>${g}</option>`).join("")}
          </select>
        </div>
        <div class="form-group"><label>Phone</label><input name="phone" value="${d.phone||""}" required /></div>
        <div class="form-group"><label>Email</label><input name="email" type="email" value="${d.email||""}" /></div>
        <div class="form-group"><label>City</label><input name="city" value="${d.city||""}" required /></div>
        <div class="form-group"><label>Last Donation</label><input name="last_donation" type="date" value="${d.last_donation||""}" /></div>
        <div class="form-group full"><label>Medical History</label><textarea name="medical_history" rows="2">${d.medical_history||""}</textarea></div>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-delete" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-add">${id ? "Update" : "Save"}</button>
      </div>
    </form>
  `);
}

async function saveDonor(e, id) {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  if (id) fd.donor_id = id;
  await api("donors.save", { method: "POST", body: fd });
  closeModal();
  toast("Donor saved", "success");
  renderPage("donors");
}

async function deleteDonor(id) {
  if (!confirm("Delete this donor?")) return;
  await api("donors.delete", { method: "DELETE", params: { id } });
  toast("Donor deleted", "success");
  renderPage("donors");
}

// ========== INVENTORY ==========
async function renderInventory() {
  const inv = await api("inventory.list");
  document.getElementById("pageArea").innerHTML = `
    <div class="section-card">
      <h3>Blood Inventory ${canEdit() ? `<button class="btn btn-add" onclick="openInventoryForm()">+ Add Stock</button>` : ""}</h3>
      <div class="table-wrap"><table>
        <thead><tr><th>ID</th><th>Group</th><th>Component</th><th>Units</th><th>Collected</th><th>Expires</th><th>Status</th>${canEdit() ? "<th>Actions</th>" : ""}</tr></thead>
        <tbody>
          ${inv.map(b => {
            const status = b.expired == 1 ? `<span class="badge badge-expired">Expired</span>` :
                           b.days_left < 7 ? `<span class="badge badge-low">Expires in ${b.days_left}d</span>` :
                           `<span class="badge badge-ok">OK</span>`;
            return `<tr>
              <td>${b.inventory_id}</td>
              <td><span class="badge badge-blood">${b.blood_group}</span></td>
              <td>${b.component}</td><td>${b.units}</td>
              <td>${b.collected_on}</td><td>${b.expires_on}</td>
              <td>${status}</td>
              ${canEdit() ? `<td>
                <button class="btn btn-edit btn-sm" onclick='openInventoryForm(${JSON.stringify(b.inventory_id)})'>Edit</button>
                <button class="btn btn-delete btn-sm" onclick='deleteInventory(${JSON.stringify(b.inventory_id)})'>Delete</button>
              </td>` : ""}
            </tr>`;
          }).join("") || `<tr><td colspan="8" class="empty-state">No stock</td></tr>`}
        </tbody>
      </table></div>
    </div>
  `;
}

async function openInventoryForm(id) {
  let b = {};
  if (id) {
    const list = await api("inventory.list");
    b = list.find(x => x.inventory_id === id) || {};
  }
  showModal(id ? "Edit Stock" : "Add Blood Stock", `
    <form onsubmit="saveInventory(event, '${id||""}')">
      <div class="form-grid">
        <div class="form-group"><label>Blood Group</label>
          <select name="blood_group" required>
            <option value="">Select</option>
            ${BLOOD_GROUPS.map(g => `<option ${b.blood_group===g?"selected":""}>${g}</option>`).join("")}
          </select>
        </div>
        <div class="form-group"><label>Component</label>
          <select name="component" required>
            <option ${b.component==="Whole Blood"?"selected":""}>Whole Blood</option>
            <option ${b.component==="Plasma"?"selected":""}>Plasma</option>
            <option ${b.component==="Platelets"?"selected":""}>Platelets</option>
            <option ${b.component==="RBC"?"selected":""}>RBC</option>
          </select>
        </div>
        <div class="form-group"><label>Units</label><input name="units" type="number" min="1" value="${b.units||""}" required /></div>
        <div class="form-group"><label>Collected On</label><input name="collected_on" type="date" value="${b.collected_on||""}" required /></div>
        <div class="form-group"><label>Expires On</label><input name="expires_on" type="date" value="${b.expires_on||""}" required /></div>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-delete" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-add">${id ? "Update" : "Save"}</button>
      </div>
    </form>
  `);
}

async function saveInventory(e, id) {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  if (id) fd.inventory_id = id;
  await api("inventory.save", { method: "POST", body: fd });
  closeModal();
  toast("Stock saved", "success");
  renderPage("inventory");
}

async function deleteInventory(id) {
  if (!confirm("Delete this stock entry?")) return;
  await api("inventory.delete", { method: "DELETE", params: { id } });
  toast("Removed", "success");
  renderPage("inventory");
}

// ========== DONATIONS ==========
async function renderDonations() {
  const isDonor = currentUser.role === "donor";

  // Donor sees only their donations + their appointments; admin/staff sees all
  const dons = isDonor
    ? await api("donations.myList", { params: { username: currentUser.username } })
    : await api("donations.list");

  const appts = isDonor
    ? await api("appointments.myList", { params: { username: currentUser.username } })
    : await api("appointments.list");

  const statusBadge = (s) => {
    const cls = s === "Approved" ? "approved" : s === "Rejected" ? "rejected" : "pending";
    return `<span class="badge badge-${cls}">${s}</span>`;
  };

  const receiptCell = (d) => {
    if (d.status === "Approved") {
      return `<button class="btn btn-add btn-sm" onclick='showReceipt(${JSON.stringify(d.donation_id)})'>📄 View / Print</button>`;
    }
    if (d.status === "Pending") {
      return `<span style="color:var(--text-muted);font-size:11.5px;">⏳ Awaiting approval</span>`;
    }
    return `<span style="color:var(--danger);font-size:11.5px;">✕ Rejected</span>`;
  };

  const actionsCell = (d) => {
    if (!canEdit() || d.status !== "Pending") return "";
    return `
      <button class="btn btn-approve btn-sm" onclick='approveDonation(${JSON.stringify(d.donation_id)})'>Approve</button>
      <button class="btn btn-reject btn-sm" onclick='rejectDonation(${JSON.stringify(d.donation_id)})'>Reject</button>
    `;
  };

  document.getElementById("pageArea").innerHTML = `
    ${isDonor ? `
      <div class="alert alert-info">
        👋 Welcome ${currentUser.full_name}! Your donations are listed below. Receipts become available once admin approves your donation.
      </div>` : ""}

    <div class="section-card">
      <h3>${isDonor ? "My Donations" : "All Donation Records"}
        ${canEdit() ? `<button class="btn btn-add" onclick="openDonationForm()">+ Record Donation</button>` : ""}
      </h3>
      <div class="table-wrap"><table>
        <thead><tr>
          <th>ID</th>${isDonor ? "" : "<th>Donor</th>"}<th>Group</th><th>Units</th><th>Date</th><th>Camp</th>
          <th>Status</th><th>Receipt</th>${canEdit() ? "<th>Actions</th>" : ""}
        </tr></thead>
        <tbody>
          ${dons.map(d => `<tr>
            <td>${d.donation_id}</td>
            ${isDonor ? "" : `<td>${d.donor_name}</td>`}
            <td><span class="badge badge-blood">${d.blood_group}</span></td>
            <td>${d.units}</td><td>${d.donation_date}</td><td>${d.camp_location || "-"}</td>
            <td>${statusBadge(d.status)}</td>
            <td>${receiptCell(d)}</td>
            ${canEdit() ? `<td>${actionsCell(d)}</td>` : ""}
          </tr>`).join("") || `<tr><td colspan="${isDonor ? 7 : (canEdit() ? 9 : 8)}" class="empty-state">${isDonor ? "You haven't donated yet. Visit a camp or contact staff to schedule a donation." : "No donations"}</td></tr>`}
        </tbody>
      </table></div>
    </div>

    <div class="section-card">
      <h3>${isDonor ? "My Donation Appointments" : "Upcoming Appointments"}
        ${isDonor && currentUser.donor_id
            ? `<button class="btn btn-add" onclick="openSelfAppointmentForm()">+ Schedule Donation</button>`
            : canEdit()
              ? `<button class="btn btn-add" onclick="openAppointmentForm()">+ Schedule</button>`
              : ""
        }
      </h3>
      ${isDonor && !currentUser.donor_id
        ? `<div class="alert alert-warning">⚠️ Your account isn't linked to a donor profile yet. Please contact staff to set it up.</div>`
        : ""}
      ${isDonor && currentUser.profile ? renderEligibilityBanner(currentUser.profile) : ""}
      <div class="table-wrap"><table>
        <thead><tr>
          <th>ID</th>${isDonor ? "" : "<th>Donor</th>"}<th>Date</th><th>Time</th><th>Status</th>
          ${isDonor ? "<th>Action</th>" : ""}
        </tr></thead>
        <tbody>
          ${appts.map(a => `<tr>
            <td>${a.appointment_id}</td>
            ${isDonor ? "" : `<td>${a.donor_name}</td>`}
            <td>${a.appointment_date}</td><td>${a.appointment_time}</td>
            <td><span class="badge badge-${a.status === "Cancelled" ? "rejected" : a.status === "Completed" ? "approved" : "pending"}">${a.status}</span></td>
            ${isDonor ? `<td>
              ${a.status === "Scheduled" ? `<button class="btn btn-delete btn-sm" onclick='cancelAppointment(${JSON.stringify(a.appointment_id)})'>Cancel</button>` : ""}
            </td>` : ""}
          </tr>`).join("") || `<tr><td colspan="${isDonor ? 5 : 5}" class="empty-state">${isDonor ? "You haven't scheduled any donations yet. Click + Schedule Donation above." : "No appointments"}</td></tr>`}
        </tbody>
      </table></div>
    </div>
  `;
}

// ---- Eligibility helper used in donor view ----
function renderEligibilityBanner(profile) {
  const elig = isEligible(profile.last_donation);
  if (elig.ok) {
    return `<div class="alert alert-info">✓ You are <strong>eligible to donate</strong>. Schedule an appointment below.</div>`;
  }
  const next = new Date(profile.last_donation);
  next.setDate(next.getDate() + 90);
  return `<div class="alert alert-warning">⏳ You last donated on <strong>${profile.last_donation}</strong>. Next eligible donation: <strong>${next.toISOString().split("T")[0]}</strong> (in ${elig.days} days). You can still schedule a date after that.</div>`;
}

// ---- Donor self-scheduling form ----
function openSelfAppointmentForm() {
  const profile = currentUser.profile || {};
  let minDate = todayISO();
  // If donor has a recent donation, suggest a date past their 90-day window
  if (profile.last_donation) {
    const next = new Date(profile.last_donation);
    next.setDate(next.getDate() + 90);
    if (next > new Date()) minDate = next.toISOString().split("T")[0];
  }

  showModal("Schedule Donation Appointment", `
    <p style="margin-bottom:14px;color:var(--text-muted);font-size:13px;">
      Pick a date and time. Staff will verify your eligibility and complete the donation when you arrive.
    </p>
    <form onsubmit="saveSelfAppointment(event)">
      <div class="form-grid">
        <div class="form-group"><label>Your Donor ID</label><input value="${currentUser.donor_id} — ${currentUser.full_name}" readonly /></div>
        <div class="form-group"><label>Blood Group</label><input value="${profile.blood_group || ""}" readonly /></div>
        <div class="form-group"><label>Appointment Date *</label><input name="appointment_date" type="date" min="${minDate}" required /></div>
        <div class="form-group"><label>Appointment Time *</label><input name="appointment_time" type="time" required /></div>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-delete" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-add">Schedule</button>
      </div>
    </form>
  `);
}

async function saveSelfAppointment(e) {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  fd.donor_id = currentUser.donor_id;
  const res = await api("appointments.save", { method: "POST", body: fd });
  if (res.ok) {
    closeModal();
    toast(`Appointment scheduled (${res.appointment_id})`, "success");
    renderPage("donations");
  } else toast(res.error || "Failed", "error");
}

async function cancelAppointment(id) {
  if (!confirm("Cancel this appointment?")) return;
  const res = await api("appointments.cancel", { method: "POST", body: { appointment_id: id } });
  if (res.ok) { toast("Appointment cancelled", "info"); renderPage("donations"); }
  else toast(res.error || "Failed", "error");
}

async function approveDonation(id) {
  if (!confirm(`Approve donation ${id}? This will add the blood to inventory and unlock the receipt for the donor.`)) return;
  const res = await api("donations.approve", { method: "POST", body: { donation_id: id, approved_by: currentUser.username } });
  if (res.ok) { toast("Donation approved, inventory updated", "success"); renderPage("donations"); }
  else toast(res.error || "Failed", "error");
}

async function rejectDonation(id) {
  if (!confirm(`Reject donation ${id}?`)) return;
  const res = await api("donations.reject", { method: "POST", body: { donation_id: id, approved_by: currentUser.username } });
  if (res.ok) { toast("Donation rejected", "info"); renderPage("donations"); }
  else toast(res.error || "Failed", "error");
}

async function openDonationForm() {
  const donors = await api("donors.list");
  showModal("Record Donation", `
    <form onsubmit="saveDonation(event)">
      <div class="form-grid">
        <div class="form-group"><label>Donor</label>
          <select name="donor_id" required onchange="document.getElementById('dGroup').value = this.options[this.selectedIndex].dataset.group || ''">
            <option value="">Select donor</option>
            ${donors.map(d => `<option value="${d.donor_id}" data-group="${d.blood_group}">${d.donor_id} — ${d.name} (${d.blood_group})</option>`).join("")}
          </select>
        </div>
        <div class="form-group"><label>Blood Group</label><input id="dGroup" name="blood_group" readonly /></div>
        <div class="form-group"><label>Units</label><input name="units" type="number" min="1" value="1" required /></div>
        <div class="form-group"><label>Date</label><input name="donation_date" type="date" value="${todayISO()}" required /></div>
        <div class="form-group full"><label>Camp / Location</label><input name="camp_location" placeholder="e.g. City Hospital Camp" /></div>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-delete" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-add">Save</button>
      </div>
    </form>
  `);
}

async function saveDonation(e) {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  await api("donations.save", { method: "POST", body: fd });
  closeModal();
  toast("Donation recorded & inventory updated", "success");
  renderPage("donations");
}

async function showReceipt(id) {
  // Donors need approved-only check
  const params = currentUser.role === "donor" ? { id, requireApproved: "1" } : { id };
  const d = await api("donations.receipt", { params });
  if (d.error) { toast(d.error, "error"); return; }

  showModal("Donation Receipt", `
    <div id="printableReceipt" style="padding:18px;border:2px dashed var(--primary);border-radius:8px;">
      <h2 style="text-align:center;color:var(--primary);margin-bottom:14px;">🩸 LifeDrop Blood Bank</h2>
      <p style="text-align:center;color:var(--text-muted);font-size:12px;margin-bottom:14px;">Official Donation Receipt</p>
      <p><strong>Receipt #:</strong> ${d.donation_id}</p>
      <p><strong>Donor:</strong> ${d.donor_name} (${d.donor_id})</p>
      <p><strong>Blood Group:</strong> ${d.blood_group}</p>
      <p><strong>Units Donated:</strong> ${d.units}</p>
      <p><strong>Date of Donation:</strong> ${d.donation_date}</p>
      <p><strong>Location:</strong> ${d.camp_location || "Blood Bank"}</p>
      <p><strong>Status:</strong> <span style="color:var(--success);font-weight:600;">✓ ${d.status}</span></p>
      ${d.approved_by ? `<p><strong>Approved By:</strong> ${d.approved_by} on ${d.approved_on}</p>` : ""}
      <hr style="margin:14px 0;">
      <p style="text-align:center;color:var(--text-muted);font-size:12px;">Thank you for saving lives! ❤️<br/>This receipt certifies your blood donation contribution.</p>
    </div>
    <div class="form-actions">
      <button class="btn btn-add" onclick="printReceipt()">🖨 Print Receipt</button>
      <button class="btn btn-edit" onclick="closeModal()">Close</button>
    </div>
  `);
}

function printReceipt() {
  const content = document.getElementById("printableReceipt").innerHTML;
  const win = window.open("", "", "width=600,height=700");
  win.document.write(`
    <html><head><title>LifeDrop Receipt</title>
    <style>
      body { font-family: sans-serif; padding: 30px; color: #1f2937; }
      h2 { color: #d32f2f; text-align: center; }
      p { line-height: 1.7; font-size: 14px; }
      hr { margin: 14px 0; border: none; border-top: 1px solid #e5e7eb; }
    </style></head><body>${content}</body></html>
  `);
  win.document.close();
  win.focus();
  setTimeout(() => { win.print(); win.close(); }, 250);
}

async function openAppointmentForm() {
  const donors = await api("donors.list");
  showModal("Schedule Appointment", `
    <form onsubmit="saveAppointment(event)">
      <div class="form-grid">
        <div class="form-group"><label>Donor</label>
          <select name="donor_id" required>
            <option value="">Select donor</option>
            ${donors.map(d => `<option value="${d.donor_id}">${d.donor_id} — ${d.name}</option>`).join("")}
          </select>
        </div>
        <div class="form-group"><label>Date</label><input name="appointment_date" type="date" required /></div>
        <div class="form-group"><label>Time</label><input name="appointment_time" type="time" required /></div>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-delete" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-add">Schedule</button>
      </div>
    </form>
  `);
}

async function saveAppointment(e) {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  await api("appointments.save", { method: "POST", body: fd });
  closeModal();
  toast("Appointment scheduled", "success");
  renderPage("donations");
}

// ========== REQUESTS ==========
async function renderRequests() {
  const reqs = await api("requests.list");
  document.getElementById("pageArea").innerHTML = `
    <div class="section-card">
      <h3>Blood Requests <button class="btn btn-add" onclick="openRequestForm()">+ New Request</button></h3>
      <div class="table-wrap"><table>
        <thead><tr><th>ID</th><th>Hospital</th><th>Patient</th><th>Group</th><th>Units</th><th>Priority</th><th>Status</th><th>Date</th><th>Actions</th></tr></thead>
        <tbody>
          ${reqs.map(r => `<tr>
            <td>${r.request_id}</td><td>${r.hospital_name}</td><td>${r.patient_name}</td>
            <td><span class="badge badge-blood">${r.blood_group}</span></td>
            <td>${r.units}</td>
            <td>${r.priority === "Emergency" ? `<span class="badge badge-emergency">Emergency</span>` : r.priority}</td>
            <td><span class="badge badge-${r.status.toLowerCase()}">${r.status}</span></td>
            <td>${r.request_date}</td>
            <td>
              ${r.status === "Pending" && (currentUser.role === "admin" || currentUser.role === "staff") ? `
                <button class="btn btn-approve btn-sm" onclick='updateRequest(${JSON.stringify(r.request_id)},"Approved")'>Approve</button>
                <button class="btn btn-reject btn-sm" onclick='updateRequest(${JSON.stringify(r.request_id)},"Rejected")'>Reject</button>
              ` : ""}
              ${r.status === "Approved" && (currentUser.role === "admin" || currentUser.role === "staff") ? `
                <button class="btn btn-issue btn-sm" onclick='updateRequest(${JSON.stringify(r.request_id)},"Issued")'>Issue</button>
              ` : ""}
            </td>
          </tr>`).join("") || `<tr><td colspan="9" class="empty-state">No requests</td></tr>`}
        </tbody>
      </table></div>
    </div>
  `;
}

async function openRequestForm() {
  const hosp = await api("hospitals.list");
  showModal("New Blood Request", `
    <form onsubmit="saveRequest(event)">
      <div class="form-grid">
        <div class="form-group"><label>Hospital</label>
          <select name="hospital_name" required>
            <option value="">Select hospital</option>
            ${hosp.map(h => `<option>${h.name}</option>`).join("")}
          </select>
        </div>
        <div class="form-group"><label>Patient Name</label><input name="patient_name" required /></div>
        <div class="form-group"><label>Blood Group</label>
          <select name="blood_group" required>
            <option value="">Select</option>
            ${BLOOD_GROUPS.map(g => `<option>${g}</option>`).join("")}
          </select>
        </div>
        <div class="form-group"><label>Units Needed</label><input name="units" type="number" min="1" value="1" required /></div>
        <div class="form-group"><label>Priority</label>
          <select name="priority" required>
            <option>Normal</option><option>Urgent</option><option>Emergency</option>
          </select>
        </div>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-delete" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-add">Submit Request</button>
      </div>
    </form>
  `);
}

async function saveRequest(e) {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  await api("requests.save", { method: "POST", body: fd });
  closeModal();
  toast("Request submitted", "success");
  renderPage("requests");
}

async function updateRequest(request_id, status) {
  await api("requests.update", { method: "POST", body: { request_id, status } });
  toast(`Request ${status.toLowerCase()}`, "success");
  renderPage("requests");
}

// ========== HOSPITALS ==========
async function renderHospitals() {
  const hosp = await api("hospitals.list");
  document.getElementById("pageArea").innerHTML = `
    <div class="section-card">
      <h3>Registered Hospitals ${canEdit() ? `<button class="btn btn-add" onclick="openHospitalForm()">+ Add Hospital</button>` : ""}</h3>
      <div class="table-wrap"><table>
        <thead><tr><th>ID</th><th>Name</th><th>City</th><th>Phone</th><th>Contact</th><th>Requests</th>${canEdit() ? "<th>Actions</th>" : ""}</tr></thead>
        <tbody>
          ${hosp.map(h => `<tr>
            <td>${h.hospital_id}</td><td>${h.name}</td><td>${h.city||"-"}</td><td>${h.phone||"-"}</td><td>${h.contact_person||"-"}</td>
            <td>${h.request_count}</td>
            ${canEdit() ? `<td>
              <button class="btn btn-edit btn-sm" onclick='openHospitalForm(${JSON.stringify(h.hospital_id)})'>Edit</button>
              <button class="btn btn-delete btn-sm" onclick='deleteHospital(${JSON.stringify(h.hospital_id)})'>Delete</button>
            </td>` : ""}
          </tr>`).join("") || `<tr><td colspan="7" class="empty-state">No hospitals</td></tr>`}
        </tbody>
      </table></div>
    </div>
  `;
}

async function openHospitalForm(id) {
  let h = {};
  if (id) {
    const list = await api("hospitals.list");
    h = list.find(x => x.hospital_id === id) || {};
  }
  showModal(id ? "Edit Hospital" : "Add Hospital", `
    <form onsubmit="saveHospital(event, '${id||""}')">
      <div class="form-grid">
        <div class="form-group"><label>Hospital Name</label><input name="name" value="${h.name||""}" required /></div>
        <div class="form-group"><label>City</label><input name="city" value="${h.city||""}" required /></div>
        <div class="form-group"><label>Phone</label><input name="phone" value="${h.phone||""}" required /></div>
        <div class="form-group"><label>Contact Person</label><input name="contact_person" value="${h.contact_person||""}" required /></div>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-delete" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-add">${id ? "Update" : "Save"}</button>
      </div>
    </form>
  `);
}

async function saveHospital(e, id) {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  if (id) fd.hospital_id = id;
  await api("hospitals.save", { method: "POST", body: fd });
  closeModal();
  toast("Hospital saved", "success");
  renderPage("hospitals");
}

async function deleteHospital(id) {
  if (!confirm("Delete this hospital?")) return;
  await api("hospitals.delete", { method: "DELETE", params: { id } });
  toast("Deleted", "success");
  renderPage("hospitals");
}

// ========== SEARCH ==========
function renderSearchUI() {
  return `
    <div class="section-card">
      <h3>Universal Search</h3>
      <div class="toolbar">
        <input id="globalSearch" placeholder="Search donors, blood units, hospitals..." oninput="runGlobalSearch()" />
        <select id="searchType" onchange="runGlobalSearch()">
          <option value="all">All</option>
          <option value="donors">Donors</option>
          <option value="inventory">Blood Units</option>
          <option value="hospitals">Hospitals</option>
          <option value="expired">Expired Stock</option>
        </select>
      </div>
      <div id="searchResults"><p class="empty-state">Type to search...</p></div>
    </div>
  `;
}

async function runGlobalSearch() {
  const q = document.getElementById("globalSearch").value;
  const type = document.getElementById("searchType").value;
  const out = document.getElementById("searchResults");
  if (!q && type !== "expired") { out.innerHTML = `<p class="empty-state">Type to search...</p>`; return; }

  const res = await api("search", { params: { q, type } });
  let html = "";

  if (res.donors?.length) {
    html += `<h4 style="margin:14px 0 8px;">Donors (${res.donors.length})</h4><table><thead><tr><th>ID</th><th>Name</th><th>Group</th><th>City</th><th>Phone</th></tr></thead><tbody>`;
    html += res.donors.map(d => `<tr><td>${d.donor_id}</td><td>${d.name}</td><td><span class="badge badge-blood">${d.blood_group}</span></td><td>${d.city||"-"}</td><td>${d.phone}</td></tr>`).join("");
    html += `</tbody></table>`;
  }
  if (res.inventory?.length) {
    html += `<h4 style="margin:14px 0 8px;">Blood Units (${res.inventory.length})</h4><table><thead><tr><th>ID</th><th>Group</th><th>Component</th><th>Units</th><th>Expires</th></tr></thead><tbody>`;
    html += res.inventory.map(b => `<tr><td>${b.inventory_id}</td><td><span class="badge badge-blood">${b.blood_group}</span></td><td>${b.component}</td><td>${b.units}</td><td>${b.expires_on}</td></tr>`).join("");
    html += `</tbody></table>`;
  }
  if (res.hospitals?.length) {
    html += `<h4 style="margin:14px 0 8px;">Hospitals (${res.hospitals.length})</h4><table><thead><tr><th>ID</th><th>Name</th><th>City</th><th>Phone</th></tr></thead><tbody>`;
    html += res.hospitals.map(h => `<tr><td>${h.hospital_id}</td><td>${h.name}</td><td>${h.city}</td><td>${h.phone}</td></tr>`).join("");
    html += `</tbody></table>`;
  }
  if (res.expired) {
    html += `<h4 style="margin:14px 0 8px;">Expired Stock (${res.expired.length})</h4>`;
    if (res.expired.length) {
      html += `<table><thead><tr><th>ID</th><th>Group</th><th>Component</th><th>Units</th><th>Expired On</th></tr></thead><tbody>`;
      html += res.expired.map(b => `<tr><td>${b.inventory_id}</td><td><span class="badge badge-blood">${b.blood_group}</span></td><td>${b.component}</td><td>${b.units}</td><td>${b.expires_on}</td></tr>`).join("");
      html += `</tbody></table>`;
    } else html += `<p class="empty-state">No expired stock</p>`;
  }

  out.innerHTML = html || `<p class="empty-state">No results</p>`;
}

// ========== REPORTS ==========
async function renderReports() {
  const r = await api("reports");
  document.getElementById("pageArea").innerHTML = `
    <div class="stats-grid">
      <div class="stat-card"><div><div class="label">Total Donations</div><div class="value">${r.totals.donations}</div></div><div class="icon">💉</div></div>
      <div class="stat-card"><div><div class="label">Total Donors</div><div class="value">${r.totals.donors}</div></div><div class="icon">👥</div></div>
      <div class="stat-card"><div><div class="label">Most Needed</div><div class="value">${r.mostNeeded?.blood_group || "-"}</div></div><div class="icon">🩸</div></div>
      <div class="stat-card"><div><div class="label">Expired Units</div><div class="value">${r.totals.expired}</div></div><div class="icon">⚠️</div></div>
    </div>

    <div class="section-card">
      <h3>Monthly Donation Report</h3>
      <table>
        <thead><tr><th>Month</th><th>Units Collected</th></tr></thead>
        <tbody>
          ${r.monthly.map(m => `<tr><td>${m.month}</td><td>${m.units}</td></tr>`).join("") || `<tr><td colspan="2" class="empty-state">No data</td></tr>`}
        </tbody>
      </table>
    </div>

    <div class="section-card">
      <h3>Statistics by Blood Group</h3>
      <table>
        <thead><tr><th>Blood Group</th><th>Donor Count</th><th>Stock (Units)</th></tr></thead>
        <tbody>
          ${r.byGroup.map(g => `<tr><td><span class="badge badge-blood">${g.blood_group}</span></td><td>${g.donor_count}</td><td>${g.units}</td></tr>`).join("")}
        </tbody>
      </table>
    </div>

    <div class="section-card">
      <h3>Expired Blood Report</h3>
      <table>
        <thead><tr><th>ID</th><th>Group</th><th>Component</th><th>Units</th><th>Expired On</th></tr></thead>
        <tbody>
          ${r.expired.map(b => `<tr><td>${b.inventory_id}</td><td><span class="badge badge-blood">${b.blood_group}</span></td><td>${b.component}</td><td>${b.units}</td><td>${b.expires_on}</td></tr>`).join("") || `<tr><td colspan="5" class="empty-state">No expired stock</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

// ========== NOTIFICATIONS ==========
async function renderNotifications() {
  const list = await api("notifications.list");
  document.getElementById("pageArea").innerHTML = `
    <div class="section-card">
      <h3>Notifications & Alerts ${canEdit() ? `<button class="btn btn-add" onclick="openNotifyForm()">+ Send Notification</button>` : ""}</h3>
      ${list.length === 0 ? `<p class="empty-state">No notifications</p>` : ""}
      ${list.map(n => `
        <div class="alert alert-${n.type === "alert" ? "danger" : "info"}">
          <strong>${n.type === "alert" ? "🚨" : "📢"}</strong>
          <div style="flex:1;">${n.message}<br><small style="color:var(--text-muted);">${n.created_date}</small></div>
        </div>
      `).join("")}
    </div>
  `;
}

function openNotifyForm() {
  showModal("Send Notification", `
    <form onsubmit="saveNotify(event)">
      <div class="form-grid">
        <div class="form-group"><label>Type</label>
          <select name="type" required>
            <option value="info">Info / Announcement</option>
            <option value="alert">Alert / Emergency</option>
          </select>
        </div>
        <div class="form-group full"><label>Message</label>
          <textarea name="message" rows="3" required></textarea>
        </div>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-delete" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-add">Send</button>
      </div>
    </form>
  `);
}

async function saveNotify(e) {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  await api("notifications.save", { method: "POST", body: fd });
  closeModal();
  toast("Notification sent", "success");
  renderPage("notifications");
}

// ========== EMERGENCY ==========
function renderEmergencyUI() {
  return `
    <div class="alert alert-danger">🚨 <strong>Emergency Response Center</strong> — Find nearest donors and check availability.</div>

    <div class="section-card">
      <h3>Find Emergency Donor / Stock</h3>
      <div class="toolbar">
        <select id="emGroup" onchange="findEmergency()">
          <option value="">Select Blood Group</option>
          ${BLOOD_GROUPS.map(g => `<option>${g}</option>`).join("")}
        </select>
        <input id="emCity" placeholder="City (optional)" oninput="findEmergency()" />
      </div>
      <div id="emResults"><p class="empty-state">Select a blood group...</p></div>
    </div>

    <div class="section-card" id="emergencyReqsCard">
      <h3>Emergency Requests</h3>
      <div id="emergencyReqs"><p class="empty-state">Loading...</p></div>
    </div>
  `;
}

async function findEmergency() {
  const g = document.getElementById("emGroup").value;
  const c = document.getElementById("emCity").value;
  const out = document.getElementById("emResults");
  if (!g) { out.innerHTML = `<p class="empty-state">Select a blood group...</p>`; loadEmergencyReqs(); return; }

  const res = await api("emergency", { params: { group: g, city: c } });
  out.innerHTML = `
    <div class="alert alert-info">
      <strong>${g}</strong> — ${res.stock} units in stock, ${res.donors.length} eligible donor(s) ${c ? `in "${c}"` : ""}
    </div>
    <table>
      <thead><tr><th>Donor ID</th><th>Name</th><th>City</th><th>Phone</th><th>Email</th></tr></thead>
      <tbody>
        ${res.donors.map(d => `<tr>
          <td>${d.donor_id}</td><td>${d.name}</td><td>${d.city||"-"}</td>
          <td><a href="tel:${d.phone}">${d.phone}</a></td>
          <td>${d.email || "-"}</td>
        </tr>`).join("") || `<tr><td colspan="5" class="empty-state">No eligible donors found</td></tr>`}
      </tbody>
    </table>
  `;

  document.getElementById("emergencyReqs").innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>ID</th><th>Hospital</th><th>Patient</th><th>Group</th><th>Units</th><th>Status</th></tr></thead>
    <tbody>
      ${res.requests.map(r => `<tr>
        <td>${r.request_id}</td><td>${r.hospital_name}</td><td>${r.patient_name}</td>
        <td><span class="badge badge-blood">${r.blood_group}</span></td>
        <td>${r.units}</td>
        <td><span class="badge badge-${r.status.toLowerCase()}">${r.status}</span></td>
      </tr>`).join("") || `<tr><td colspan="6" class="empty-state">No emergency requests</td></tr>`}
    </tbody>
  </table></div>`;
}

async function loadEmergencyReqs() {
  const res = await api("emergency", { params: { group: "", city: "" } });
  const reqs = res.requests || [];
  document.getElementById("emergencyReqs").innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>ID</th><th>Hospital</th><th>Patient</th><th>Group</th><th>Units</th><th>Status</th></tr></thead>
    <tbody>
      ${reqs.map(r => `<tr>
        <td>${r.request_id}</td><td>${r.hospital_name}</td><td>${r.patient_name}</td>
        <td><span class="badge badge-blood">${r.blood_group}</span></td>
        <td>${r.units}</td>
        <td><span class="badge badge-${r.status.toLowerCase()}">${r.status}</span></td>
      </tr>`).join("") || `<tr><td colspan="6" class="empty-state">No emergency requests</td></tr>`}
    </tbody>
  </table></div>`;
}

// ========== ACCOUNT ==========
function renderAccount() {
  return `
    <div class="section-card">
      <h3>Account Details</h3>
      <div class="form-grid">
        <div class="form-group"><label>Username</label><input value="${currentUser.username}" readonly /></div>
        <div class="form-group"><label>Name</label><input value="${currentUser.full_name}" readonly /></div>
        <div class="form-group"><label>Role</label><input value="${ROLE_LABELS[currentUser.role]}" readonly /></div>
      </div>
    </div>

    <div class="section-card">
      <h3>Change Password</h3>
      <form onsubmit="changePass(event)">
        <div class="form-grid">
          <div class="form-group"><label>Current Password</label><input name="old" type="password" required /></div>
          <div class="form-group"><label>New Password</label><input name="new" type="password" minlength="6" required /></div>
          <div class="form-group"><label>Confirm</label><input name="confirm" type="password" minlength="6" required /></div>
        </div>
        <div class="form-actions"><button type="submit" class="btn btn-add">Update Password</button></div>
      </form>
    </div>
  `;
}

async function changePass(e) {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  if (fd.new !== fd.confirm) { toast("Passwords don't match", "error"); return; }
  const res = await api("changePassword", { method: "POST", body: { username: currentUser.username, old: fd.old, new: fd.new } });
  if (res.ok) { e.target.reset(); toast("Password updated", "success"); }
  else toast(res.error || "Failed", "error");
}

// ========== DATABASE SCHEMA BROWSER ==========
async function renderSchema() {
  const [tables, views, triggers] = await Promise.all([
    api("sql.tables"), api("sql.views"), api("sql.triggers")
  ]);

  // FK lookup: which columns are foreign keys?
  const fkMap = {}; // tableName -> { columnName -> "refTable.refCol" }
  tables.forEach(t => {
    fkMap[t.name] = {};
    t.foreign_keys.forEach(fk => {
      fkMap[t.name][fk.from] = `${fk.table}.${fk.to}`;
    });
  });

  document.getElementById("pageArea").innerHTML = `
    <div class="alert alert-info">
      🗄️ <strong>Database Schema Browser</strong> — Live introspection of <code>lifedrop.db</code> (SQLite).
      Showing <b>${tables.length} tables</b>, <b>${views.length} views</b>, and <b>${triggers.length} triggers</b>.
    </div>

    <div class="section-card">
      <h3>📋 Tables</h3>
      <div class="schema-grid">
        ${tables.map(t => `
          <div class="schema-table">
            <div class="schema-table-header">
              <span class="name">${t.name}</span>
              <span class="count">${t.row_count} rows</span>
            </div>
            ${t.columns.map(col => {
              const flags = [];
              if (col.pk) flags.push(`<span class="flag flag-pk">PK</span>`);
              if (fkMap[t.name][col.name]) flags.push(`<span class="flag flag-fk" title="→ ${fkMap[t.name][col.name]}">FK</span>`);
              if (col.notnull) flags.push(`<span class="flag flag-nn">NOT NULL</span>`);
              return `
                <div class="schema-col">
                  <span class="col-name">${col.name}</span>
                  <span class="col-type">${col.type || "TEXT"}</span>
                  <span class="col-flags">${flags.join("")}</span>
                </div>`;
            }).join("")}
            ${t.foreign_keys.length ? `
              <div class="schema-fks">
                ${t.foreign_keys.map(fk => `${fk.from} → ${fk.table}(${fk.to})`).join(" • ")}
              </div>` : ""}
          </div>
        `).join("")}
      </div>
    </div>

    <div class="section-card">
      <h3>👁️ Views</h3>
      ${views.map(v => `
        <div style="margin-bottom:14px;">
          <h4 style="font-family:monospace;color:var(--primary);margin-bottom:6px;">${v.name}</h4>
          <div class="sql-block">${highlightSQL(v.sql)}</div>
        </div>
      `).join("") || `<p class="empty-state">No views</p>`}
    </div>

    <div class="section-card">
      <h3>⚡ Triggers</h3>
      ${triggers.map(t => `
        <div style="margin-bottom:14px;">
          <h4 style="font-family:monospace;color:var(--primary);margin-bottom:6px;">${t.name} <small style="color:var(--text-muted);font-weight:normal;">on ${t.tbl_name}</small></h4>
          <div class="sql-block">${highlightSQL(t.sql)}</div>
        </div>
      `).join("") || `<p class="empty-state">No triggers</p>`}
    </div>
  `;
}

// ========== SQL CONSOLE ==========
async function renderSqlConsole() {
  const examples = await api("sql.examples");
  // Group by category
  const grouped = {};
  examples.forEach(ex => {
    grouped[ex.category] = grouped[ex.category] || [];
    grouped[ex.category].push(ex);
  });

  document.getElementById("pageArea").innerHTML = `
    <div class="alert alert-info">
      ⌨️ <strong>SQL Console</strong> — Run live SELECT queries against the database. Read-only for safety.
    </div>

    <div class="section-card">
      <h3>Run a Query</h3>
      <div class="sql-runner">
        <textarea id="sqlInput" placeholder="SELECT * FROM donors WHERE blood_group = 'O+'">SELECT * FROM v_stock_summary;</textarea>
        <div style="display:flex;gap:8px;">
          <button class="btn btn-add" onclick="runSql()">▶ Run Query</button>
          <button class="btn btn-edit" onclick="document.getElementById('sqlInput').value=''">Clear</button>
        </div>
        <div id="sqlResult"></div>
      </div>
    </div>

    <div class="section-card">
      <h3>📚 Example Queries (click to load)</h3>
      ${Object.entries(grouped).map(([cat, items]) => `
        <h4 style="margin:14px 0 10px;color:var(--text);font-size:13px;text-transform:uppercase;letter-spacing:0.5px;">${cat}</h4>
        <div class="example-grid">
          ${items.map(ex => `
            <div class="example-card" onclick='loadExample(${JSON.stringify(ex.sql)})'>
              <div class="cat">${ex.category}</div>
              <div class="title">${ex.title}</div>
              <div class="preview">${ex.sql.length > 90 ? ex.sql.slice(0,90) + "..." : ex.sql}</div>
            </div>
          `).join("")}
        </div>
      `).join("")}
    </div>
  `;
}

function loadExample(sql) {
  document.getElementById("sqlInput").value = sql + ";";
  document.getElementById("sqlInput").scrollIntoView({ behavior: "smooth", block: "start" });
  runSql();
}

async function runSql() {
  const q = document.getElementById("sqlInput").value.trim();
  const out = document.getElementById("sqlResult");
  if (!q) { out.innerHTML = `<p class="empty-state">Enter a query first</p>`; return; }

  out.innerHTML = `<p class="empty-state">Running...</p>`;
  const res = await api("sql.execute", { method: "POST", body: { query: q } });

  if (!res.ok) {
    out.innerHTML = `<div class="alert alert-danger" style="margin-top:10px;">❌ <strong>Error:</strong> ${res.error}</div>`;
    return;
  }

  if (!res.rows.length) {
    out.innerHTML = `
      <div class="sql-meta" style="margin-top:10px;">
        <span>✓ Query executed</span>
        <span>0 rows</span>
        <span>${res.elapsed_ms} ms</span>
      </div>
      <p class="empty-state">No results</p>`;
    return;
  }

  out.innerHTML = `
    <div class="sql-meta" style="margin-top:10px;">
      <span>✓ Query executed</span>
      <span><strong>${res.row_count}</strong> row(s)</span>
      <span>⏱ ${res.elapsed_ms} ms</span>
    </div>
    <div class="table-wrap" style="margin-top:10px;">
      <table>
        <thead><tr>${res.columns.map(c => `<th>${c}</th>`).join("")}</tr></thead>
        <tbody>
          ${res.rows.map(r => `<tr>${res.columns.map(c => `<td>${r[c] === null ? '<i style="color:#9ca3af;">NULL</i>' : r[c]}</td>`).join("")}</tr>`).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function highlightSQL(sql) {
  if (!sql) return "";
  const keywords = ["SELECT","FROM","WHERE","GROUP","BY","HAVING","ORDER","JOIN","INNER","LEFT","RIGHT","OUTER","ON","AS","AND","OR","NOT","IN","BETWEEN","LIKE","IS","NULL","CREATE","TABLE","VIEW","TRIGGER","INDEX","INSERT","INTO","VALUES","UPDATE","SET","DELETE","BEGIN","END","CASE","WHEN","THEN","ELSE","SUM","COUNT","AVG","MIN","MAX","DISTINCT","UNION","WITH","BEFORE","AFTER","INSTEAD","OF","FOR","EACH","ROW","NEW","OLD","REFERENCES","FOREIGN","KEY","PRIMARY","UNIQUE","CHECK","DEFAULT","CASCADE","RAISE","ABORT","DATE","DATETIME","STRFTIME","JULIANDAY","CAST","CURRENT_TIMESTAMP","IFNULL","COALESCE","LIMIT"];
  // escape HTML first
  let safe = sql.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  // strings
  safe = safe.replace(/'([^']*)'/g, `<span class="sql-string">'$1'</span>`);
  // comments
  safe = safe.replace(/(--[^\n]*)/g, `<span class="sql-comment">$1</span>`);
  // keywords
  const re = new RegExp(`\\b(${keywords.join("|")})\\b`, "gi");
  safe = safe.replace(re, `<span class="sql-keyword">$1</span>`);
  // numbers
  safe = safe.replace(/\b(\d+)\b/g, `<span class="sql-number">$1</span>`);
  return safe;
}

// ========== FEATURE 1: AUDIT LOG ==========
async function renderAudit() {
  const [logs, stats] = await Promise.all([api("audit.list"), api("audit.stats")]);

  document.getElementById("pageArea").innerHTML = `
    <div class="stats-grid">
      <div class="stat-card"><div><div class="label">Total Changes</div><div class="value">${stats.total}</div></div><div class="icon">📜</div></div>
      <div class="stat-card"><div><div class="label">Tables Tracked</div><div class="value">${stats.by_table.length}</div></div><div class="icon">🗄️</div></div>
      <div class="stat-card"><div><div class="label">Active Users</div><div class="value">${stats.by_user.length}</div></div><div class="icon">👤</div></div>
    </div>

    <div class="section-card">
      <h3>🔍 Filter Audit Log</h3>
      <div class="toolbar">
        <select id="auditTable" onchange="reloadAudit()">
          <option value="">All tables</option>
          ${stats.by_table.map(t => `<option value="${t.table_name}">${t.table_name} (${t.c})</option>`).join("")}
        </select>
        <select id="auditUser" onchange="reloadAudit()">
          <option value="">All users</option>
          ${stats.by_user.map(u => `<option value="${u.changed_by}">${u.changed_by} (${u.c})</option>`).join("")}
        </select>
      </div>
    </div>

    <div class="section-card">
      <h3>📋 Change History <small style="color:var(--text-muted);font-weight:normal;">(latest 500)</small></h3>
      <div id="auditList">${renderAuditList(logs)}</div>
    </div>
  `;
}

function renderAuditList(logs) {
  if (!logs.length) return `<p class="empty-state">No audit entries yet — make some changes to see them tracked here.</p>`;
  return logs.map(l => `
    <div class="audit-row">
      <span class="audit-action action-${l.action}">${l.action}</span>
      <span class="audit-table-tag">${l.table_name}</span>
      <span style="flex:1;">${l.details || "-"}</span>
      <span class="audit-meta">by <strong>${l.changed_by || "system"}</strong> · ${l.timestamp}</span>
    </div>
  `).join("");
}

async function reloadAudit() {
  const tbl = document.getElementById("auditTable").value;
  const user = document.getElementById("auditUser").value;
  const logs = await api("audit.list", { params: { table: tbl, user } });
  document.getElementById("auditList").innerHTML = renderAuditList(logs);
}

// ========== FEATURE 3: BLOOD COMPATIBILITY MATRIX ==========
async function renderCompatibility() {
  const data = await api("compatibility.list");
  const groups = ["O-","O+","A-","A+","B-","B+","AB-","AB+"];

  // Build lookup: compat[donor][recipient] = 0/1
  const lookup = {};
  groups.forEach(g => { lookup[g] = {}; });
  data.forEach(r => { lookup[r.donor_group][r.recipient_group] = r.is_compatible; });

  document.getElementById("pageArea").innerHTML = `
    <div class="alert alert-info">
      🧬 <strong>Blood Compatibility Matrix</strong> — Read row → column. A ✓ means the donor (row) can give blood to that recipient (column).
      <br/>Rule highlights: <strong>O-</strong> is the universal donor • <strong>AB+</strong> is the universal recipient.
    </div>

    <div class="section-card">
      <h3>Donor → Recipient Compatibility</h3>
      <div style="overflow-x:auto;text-align:center;">
        <table class="compat-matrix">
          <thead>
            <tr>
              <th>Donor ↓ \\ Recipient →</th>
              ${groups.map(g => `<th>${g}</th>`).join("")}
            </tr>
          </thead>
          <tbody>
            ${groups.map(donor => `
              <tr>
                <td class="label">${donor}</td>
                ${groups.map(rcv => `
                  <td class="${lookup[donor][rcv] ? "compat-yes" : "compat-no"}">
                    ${lookup[donor][rcv] ? "✓" : "✕"}
                  </td>`).join("")}
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
      <div class="compat-legend">
        <span>✓ Compatible</span>
        <span>✕ Incompatible</span>
      </div>
    </div>

    <div class="section-card">
      <h3>🔎 Quick Lookup</h3>
      <p style="color:var(--text-muted);font-size:13px;margin-bottom:10px;">
        Select a blood group to see who they can donate to and receive from.
      </p>
      <div class="toolbar">
        <select id="compatGroup" onchange="lookupCompat()">
          <option value="">Choose a blood group...</option>
          ${groups.map(g => `<option>${g}</option>`).join("")}
        </select>
      </div>
      <div id="compatResult"></div>
    </div>
  `;
}

async function lookupCompat() {
  const g = document.getElementById("compatGroup").value;
  const out = document.getElementById("compatResult");
  if (!g) { out.innerHTML = ""; return; }
  const [canGiveTo, canReceiveFrom] = await Promise.all([
    api("compatibility.recipients_for", { params: { group: g } }),
    api("compatibility.donors_for", { params: { group: g } })
  ]);
  out.innerHTML = `
    <div class="alert alert-info" style="margin-top:14px;">
      <div>
        <strong>${g} can donate to:</strong>
        ${canGiveTo.map(x => `<span class="badge badge-blood" style="margin:2px;">${x}</span>`).join(" ")}
        <br/>
        <strong>${g} can receive from:</strong>
        ${canReceiveFrom.map(x => `<span class="badge badge-blood" style="margin:2px;">${x}</span>`).join(" ")}
      </div>
    </div>
  `;
}

// ========== FEATURE 5: RECIPIENTS / TRANSFUSION TRACKING ==========
async function renderRecipients() {
  const list = await api("recipients.list");
  document.getElementById("pageArea").innerHTML = `
    <div class="alert alert-info">
      🩹 <strong>Recipient Records</strong> — Every issued blood unit is traced back to the original donor(s). Click any recipient to see the full chain.
    </div>

    <div class="section-card">
      <h3>All Recipients <small style="color:var(--text-muted);font-weight:normal;">(${list.length} records)</small></h3>
      <div class="table-wrap"><table>
        <thead><tr><th>Recipient ID</th><th>Patient</th><th>Hospital</th><th>Blood</th><th>Units</th><th>Issued On</th><th>Issued By</th><th>Sources</th><th>Action</th></tr></thead>
        <tbody>
          ${list.map(r => `<tr>
            <td><strong>${r.recipient_id}</strong></td>
            <td>${r.patient_name}</td>
            <td>${r.hospital_name || "-"}</td>
            <td><span class="badge badge-blood">${r.blood_group}</span></td>
            <td>${r.total_units}</td>
            <td>${r.issued_on}</td>
            <td>${r.issued_by || "-"}</td>
            <td>${r.source_count} donor(s)</td>
            <td><button class="btn btn-edit btn-sm" onclick='traceRecipient(${JSON.stringify(r.recipient_id)})'>🔍 Trace</button></td>
          </tr>`).join("") || `<tr><td colspan="9" class="empty-state">No transfusions yet. Issue a blood request to create one.</td></tr>`}
        </tbody>
      </table></div>
    </div>
  `;
}

async function traceRecipient(id) {
  const t = await api("recipients.trace", { params: { id } });
  if (t.error) { toast(t.error, "error"); return; }
  const r = t.recipient;

  showModal(`Transfusion Trace: ${r.recipient_id}`, `
    <div style="padding:8px 0;">
      <p style="font-size:13px;margin-bottom:6px;"><strong>Patient:</strong> ${r.patient_name} (${r.blood_group})</p>
      <p style="font-size:13px;margin-bottom:6px;"><strong>Hospital:</strong> ${r.hospital_name || "-"}</p>
      <p style="font-size:13px;margin-bottom:6px;"><strong>Total Units:</strong> ${r.total_units}</p>
      <p style="font-size:13px;margin-bottom:6px;"><strong>Issued On:</strong> ${r.issued_on} by <strong>${r.issued_by || "-"}</strong></p>
    </div>

    <h4 style="margin:14px 0 8px;">Source Donors (${t.sources.length})</h4>
    <div class="trace-flow">
      ${t.sources.map(s => `
        <div class="trace-node">
          <strong>${s.donor_id || "Manual entry"}</strong>
          ${s.donor_name || ""}<br/>
          ${s.donor_blood_group || ""}
          <div style="font-size:10.5px;color:var(--text-muted);margin-top:4px;">
            ${s.units_used} unit(s) from ${s.inventory_id}
          </div>
        </div>
        <span class="trace-arrow">→</span>
      `).join("")}
      <div class="trace-node" style="border-color:var(--success);">
        <strong style="color:var(--success);">${r.patient_name}</strong>
        Patient<br/>${r.blood_group}
      </div>
    </div>

    <div class="form-actions">
      <button class="btn btn-edit" onclick="closeModal()">Close</button>
    </div>
  `);
}

// ----------------- HELPERS -----------------
function canEdit() {
  return currentUser.role === "admin" || currentUser.role === "staff";
}

function todayISO() {
  return new Date().toISOString().split("T")[0];
}

function showModal(title, body) {
  document.getElementById("modalTitle").textContent = title;
  document.getElementById("modalBody").innerHTML = body;
  document.getElementById("modal").classList.remove("hidden");
}

function closeModal() {
  document.getElementById("modal").classList.add("hidden");
}

function toast(msg, type = "info") {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.className = `toast ${type}`;
  t.classList.remove("hidden");
  setTimeout(() => t.classList.add("hidden"), 3000);
}

// Auto-load emergency requests when page opens
document.addEventListener("click", e => {
  if (e.target.closest('.nav-item[data-page="emergency"]')) {
    setTimeout(loadEmergencyReqs, 100);
  }
});
