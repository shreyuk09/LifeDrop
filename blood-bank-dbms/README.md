# 🩸 LifeDrop — Blood Bank Management System

A DBMS Mini Project with a **Python backend + SQLite database** and a clean HTML/CSS/JS frontend.

## 🛠 Tech Stack

| Layer    | Technology |
|----------|------------|
| Frontend | HTML5, CSS3, JavaScript (vanilla, fetch API) |
| Backend  | Python 3 (stdlib `http.server`, no external deps) |
| Database | SQLite 3 (file-based, zero-config) |

## ▶️ How to Run (One Command)

```bash
cd "blood-bank-dbms"
python3 server.py
```

Then open: **http://localhost:8000**

The first run auto-creates `lifedrop.db` with all tables, views, and sample data.

## 🔑 Demo Login

| Role   | Username | Password    |
|--------|----------|-------------|
| Admin  | `admin`  | `admin123`  |
| Staff  | `staff`  | `staff123`  |
| Doctor | `doctor` | `doctor123` |
| Donor  | `donor`  | `donor123`  |

## 📁 Project Structure

```
blood-bank-dbms/
├── server.py         ← Python HTTP server + SQLite (all backend logic)
├── index.html        ← UI layout
├── styles.css        ← Stylesheet
├── app.js            ← Frontend logic (fetch API)
├── lifedrop.db       ← Auto-created SQLite database
├── schema.sql        ← MySQL version of schema (for submission)
├── setup.php         ← MySQL setup (if using XAMPP instead)
├── api.php           ← PHP version of API (XAMPP alternative)
└── config/db.php     ← MySQL config (XAMPP alternative)
```

> The project ships with **both** backends:
> - **`server.py`** — runs out-of-the-box on any Mac/Linux/Windows with Python 3
> - **PHP + MySQL** — for the traditional college DBMS submission with XAMPP

## ✨ Features (All 10 Modules)

1. **User Login & Roles** — 4 roles, role-based menu, password change
2. **Donor Management** — CRUD with auto-eligibility (90-day rule)
3. **Blood Inventory** — Stock by group, expiry tracking, low-stock alerts, plasma/platelets/RBC
4. **Blood Donations** — Recording, appointments, auto-updates inventory, printable receipts
5. **Blood Requests & Issue** — Hospital requests, approve/reject/issue workflow, FIFO inventory deduction
6. **Hospital Management** — Registry with request history
7. **Search & Filter** — Universal search across donors, units, hospitals, expired stock
8. **Reports & Analytics** — Monthly donations, donor stats, most-needed group, expired report
9. **Notifications** — Alerts for low stock, emergencies, camp announcements
10. **Emergency Availability** — Find nearest eligible donor by group & city

## 🗄️ DBMS Concepts Demonstrated

- **8 Tables:** users, donors, hospitals, blood_inventory, donations, appointments, blood_requests, notifications
- **Constraints:** PRIMARY KEY, FOREIGN KEY, CHECK, NOT NULL, UNIQUE
- **4 Views:** `v_stock_summary`, `v_eligible_donors`, `v_expired_stock`, `v_low_stock`
- **Joins:** `donations ⨝ donors`, correlated subqueries
- **Aggregation:** GROUP BY, HAVING, SUM, COUNT
- **Referential integrity:** ON DELETE CASCADE / SET NULL
- **Parameterized queries:** SQL-injection-safe throughout
- **Multi-step transactions:** Recording a donation atomically updates donor's `last_donation` AND inserts into `blood_inventory`; issuing blood does FIFO deduction across stock entries

## 🧪 Sample SQL (for viva)

```sql
-- All eligible O+ donors
SELECT * FROM v_eligible_donors WHERE blood_group = 'O+';

-- Total stock by blood group
SELECT * FROM v_stock_summary;

-- Pending emergency requests
SELECT * FROM blood_requests WHERE priority='Emergency' AND status='Pending';

-- Donor count per group
SELECT blood_group, COUNT(*) FROM donors GROUP BY blood_group;
```

## ⚠️ Reset Data

To restore fresh sample data, delete `lifedrop.db` and restart the server:
```bash
rm lifedrop.db && python3 server.py
```
