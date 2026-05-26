#!/usr/bin/env python3
"""
LifeDrop — Blood Bank Management System
Python HTTP server + SQLite backend (zero dependencies)

Run:   python3 server.py
Open:  http://localhost:8000
"""

import json
import os
import sqlite3
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse, parse_qs

HOST = "localhost"
PORT = 8000
DB_FILE = os.path.join(os.path.dirname(__file__), "lifedrop.db")
STATIC_DIR = os.path.dirname(os.path.abspath(__file__))


# =============================================================
# DATABASE SETUP
# =============================================================
def get_conn():
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    """Create schema + seed data if db doesn't exist."""
    if os.path.exists(DB_FILE):
        return
    print(f"📦 Creating database at {DB_FILE}")
    conn = get_conn()
    c = conn.cursor()

    # ---- Tables ----
    c.executescript("""
    CREATE TABLE users (
        user_id    INTEGER PRIMARY KEY AUTOINCREMENT,
        username   TEXT UNIQUE NOT NULL,
        password   TEXT NOT NULL,
        full_name  TEXT NOT NULL,
        role       TEXT NOT NULL CHECK(role IN ('admin','staff','doctor','donor')),
        email      TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE donors (
        donor_id        TEXT PRIMARY KEY,
        username        TEXT,
        name            TEXT NOT NULL,
        age             INTEGER CHECK(age BETWEEN 18 AND 65),
        gender          TEXT CHECK(gender IN ('Male','Female','Other')),
        blood_group     TEXT NOT NULL CHECK(blood_group IN ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
        phone           TEXT NOT NULL,
        email           TEXT,
        city            TEXT,
        medical_history TEXT,
        last_donation   DATE,
        created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (username) REFERENCES users(username) ON DELETE SET NULL
    );

    CREATE TABLE hospitals (
        hospital_id    TEXT PRIMARY KEY,
        name           TEXT NOT NULL,
        city           TEXT,
        phone          TEXT,
        contact_person TEXT,
        created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE blood_inventory (
        inventory_id  TEXT PRIMARY KEY,
        blood_group   TEXT NOT NULL CHECK(blood_group IN ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
        component     TEXT DEFAULT 'Whole Blood' CHECK(component IN ('Whole Blood','Plasma','Platelets','RBC')),
        units         INTEGER NOT NULL CHECK(units >= 0),
        collected_on  DATE NOT NULL,
        expires_on    DATE NOT NULL,
        source_donor  TEXT REFERENCES donors(donor_id) ON DELETE SET NULL
    );

    CREATE TABLE donations (
        donation_id   TEXT PRIMARY KEY,
        donor_id      TEXT NOT NULL,
        blood_group   TEXT NOT NULL,
        units         INTEGER DEFAULT 1,
        donation_date DATE NOT NULL,
        camp_location TEXT,
        status        TEXT DEFAULT 'Pending' CHECK(status IN ('Pending','Approved','Rejected')),
        approved_by   TEXT,
        approved_on   DATE,
        FOREIGN KEY (donor_id) REFERENCES donors(donor_id) ON DELETE CASCADE
    );

    CREATE TABLE appointments (
        appointment_id   TEXT PRIMARY KEY,
        donor_id         TEXT NOT NULL,
        appointment_date DATE NOT NULL,
        appointment_time TEXT NOT NULL,
        status           TEXT DEFAULT 'Scheduled',
        FOREIGN KEY (donor_id) REFERENCES donors(donor_id) ON DELETE CASCADE
    );

    CREATE TABLE blood_requests (
        request_id    TEXT PRIMARY KEY,
        hospital_id   TEXT,
        hospital_name TEXT,
        patient_name  TEXT NOT NULL,
        blood_group   TEXT NOT NULL,
        units         INTEGER NOT NULL,
        priority      TEXT DEFAULT 'Normal' CHECK(priority IN ('Normal','Urgent','Emergency')),
        status        TEXT DEFAULT 'Pending' CHECK(status IN ('Pending','Approved','Rejected','Issued')),
        request_date  DATE NOT NULL,
        FOREIGN KEY (hospital_id) REFERENCES hospitals(hospital_id) ON DELETE SET NULL
    );

    CREATE TABLE notifications (
        notif_id     INTEGER PRIMARY KEY AUTOINCREMENT,
        type         TEXT DEFAULT 'info' CHECK(type IN ('info','alert')),
        message      TEXT NOT NULL,
        created_date DATE NOT NULL
    );

    -- ============================================================
    -- FEATURE 1: AUDIT LOG (tracks every change to key tables)
    -- ============================================================
    CREATE TABLE audit_log (
        log_id      INTEGER PRIMARY KEY AUTOINCREMENT,
        table_name  TEXT NOT NULL,
        record_id   TEXT,
        action      TEXT NOT NULL CHECK(action IN ('INSERT','UPDATE','DELETE')),
        changed_by  TEXT,
        details     TEXT,
        timestamp   TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    -- Session table to capture which user is making changes (used by audit triggers)
    CREATE TABLE _session (
        id       INTEGER PRIMARY KEY CHECK(id = 1),
        username TEXT DEFAULT 'system'
    );
    INSERT INTO _session (id, username) VALUES (1, 'system');

    -- ============================================================
    -- FEATURE 3: BLOOD COMPATIBILITY MATRIX
    -- ============================================================
    CREATE TABLE blood_compatibility (
        donor_group     TEXT NOT NULL,
        recipient_group TEXT NOT NULL,
        is_compatible   INTEGER NOT NULL CHECK(is_compatible IN (0,1)),
        PRIMARY KEY (donor_group, recipient_group)
    );

    -- ============================================================
    -- FEATURE 5: RECIPIENTS (patient tracking) + source links
    -- ============================================================
    CREATE TABLE recipients (
        recipient_id   TEXT PRIMARY KEY,
        request_id     TEXT NOT NULL,
        patient_name   TEXT NOT NULL,
        hospital_name  TEXT,
        blood_group    TEXT NOT NULL,
        total_units    INTEGER NOT NULL,
        issued_on      DATE NOT NULL,
        issued_by      TEXT,
        FOREIGN KEY (request_id) REFERENCES blood_requests(request_id) ON DELETE CASCADE
    );

    -- Junction table linking each recipient to the donor(s) whose blood they received
    CREATE TABLE recipient_sources (
        source_id     INTEGER PRIMARY KEY AUTOINCREMENT,
        recipient_id  TEXT NOT NULL,
        donor_id      TEXT,
        inventory_id  TEXT,
        units_used    INTEGER NOT NULL,
        FOREIGN KEY (recipient_id) REFERENCES recipients(recipient_id) ON DELETE CASCADE
    );

    -- ---- Views ----
    CREATE VIEW v_stock_summary AS
        SELECT blood_group, SUM(units) AS total_units
        FROM blood_inventory
        WHERE expires_on >= date('now')
        GROUP BY blood_group;

    CREATE VIEW v_eligible_donors AS
        SELECT donor_id, name, blood_group, city, phone
        FROM donors
        WHERE last_donation IS NULL
           OR CAST(julianday('now') - julianday(last_donation) AS INT) >= 90;

    CREATE VIEW v_expired_stock AS
        SELECT * FROM blood_inventory WHERE expires_on < date('now');

    CREATE VIEW v_low_stock AS
        SELECT blood_group, SUM(units) AS units
        FROM blood_inventory
        WHERE expires_on >= date('now')
        GROUP BY blood_group
        HAVING SUM(units) < 5;

    -- ---- Triggers ----

    -- Trigger 1: Emergency request auto-creates an alert notification
    CREATE TRIGGER trg_emergency_alert
    AFTER INSERT ON blood_requests
    WHEN NEW.priority = 'Emergency'
    BEGIN
        INSERT INTO notifications (type, message, created_date)
        VALUES ('alert', 'AUTO: Emergency request ' || NEW.request_id || ' for ' || NEW.blood_group, date('now'));
    END;

    -- Trigger 2: After issuing a request, log it in notifications
    CREATE TRIGGER trg_request_issued
    AFTER UPDATE OF status ON blood_requests
    WHEN NEW.status = 'Issued' AND OLD.status != 'Issued'
    BEGIN
        INSERT INTO notifications (type, message, created_date)
        VALUES ('info', 'Request ' || NEW.request_id || ' issued: ' || NEW.units || ' units of ' || NEW.blood_group, date('now'));
    END;

    -- Trigger 3: When donation approved, log it
    CREATE TRIGGER trg_donation_approved
    AFTER UPDATE OF status ON donations
    WHEN NEW.status = 'Approved' AND OLD.status = 'Pending'
    BEGIN
        INSERT INTO notifications (type, message, created_date)
        VALUES ('info', 'Donation ' || NEW.donation_id || ' approved — receipt available to donor', date('now'));
    END;

    -- Trigger 4: Prevent negative blood units
    CREATE TRIGGER trg_prevent_negative_stock
    BEFORE UPDATE OF units ON blood_inventory
    WHEN NEW.units < 0
    BEGIN
        SELECT RAISE(ABORT, 'Stock units cannot go negative');
    END;

    -- ============================================================
    -- AUDIT TRIGGERS (Feature 1) — log every change automatically
    -- ============================================================

    -- DONORS
    CREATE TRIGGER trg_audit_donors_insert AFTER INSERT ON donors
    BEGIN
      INSERT INTO audit_log (table_name, record_id, action, changed_by, details)
      VALUES ('donors', NEW.donor_id, 'INSERT',
              (SELECT username FROM _session WHERE id=1),
              'Added donor: ' || NEW.name || ' (' || NEW.blood_group || ', ' || COALESCE(NEW.city,'-') || ')');
    END;

    CREATE TRIGGER trg_audit_donors_update AFTER UPDATE ON donors
    BEGIN
      INSERT INTO audit_log (table_name, record_id, action, changed_by, details)
      VALUES ('donors', NEW.donor_id, 'UPDATE',
              (SELECT username FROM _session WHERE id=1),
              'Updated donor: ' || NEW.name);
    END;

    CREATE TRIGGER trg_audit_donors_delete AFTER DELETE ON donors
    BEGIN
      INSERT INTO audit_log (table_name, record_id, action, changed_by, details)
      VALUES ('donors', OLD.donor_id, 'DELETE',
              (SELECT username FROM _session WHERE id=1),
              'Deleted donor: ' || OLD.name || ' (' || OLD.blood_group || ')');
    END;

    -- DONATIONS
    CREATE TRIGGER trg_audit_donations_insert AFTER INSERT ON donations
    BEGIN
      INSERT INTO audit_log (table_name, record_id, action, changed_by, details)
      VALUES ('donations', NEW.donation_id, 'INSERT',
              (SELECT username FROM _session WHERE id=1),
              'Recorded donation: ' || NEW.units || ' unit(s) of ' || NEW.blood_group || ' from donor ' || NEW.donor_id);
    END;

    CREATE TRIGGER trg_audit_donations_update AFTER UPDATE OF status ON donations
    BEGIN
      INSERT INTO audit_log (table_name, record_id, action, changed_by, details)
      VALUES ('donations', NEW.donation_id, 'UPDATE',
              (SELECT username FROM _session WHERE id=1),
              'Donation ' || NEW.donation_id || ' status: ' || OLD.status || ' → ' || NEW.status);
    END;

    -- INVENTORY
    CREATE TRIGGER trg_audit_inventory_insert AFTER INSERT ON blood_inventory
    BEGIN
      INSERT INTO audit_log (table_name, record_id, action, changed_by, details)
      VALUES ('blood_inventory', NEW.inventory_id, 'INSERT',
              (SELECT username FROM _session WHERE id=1),
              'Stock added: ' || NEW.units || ' units ' || NEW.blood_group || ' (' || NEW.component || ')');
    END;

    CREATE TRIGGER trg_audit_inventory_delete AFTER DELETE ON blood_inventory
    BEGIN
      INSERT INTO audit_log (table_name, record_id, action, changed_by, details)
      VALUES ('blood_inventory', OLD.inventory_id, 'DELETE',
              (SELECT username FROM _session WHERE id=1),
              'Stock removed: ' || OLD.units || ' units ' || OLD.blood_group);
    END;

    -- REQUESTS
    CREATE TRIGGER trg_audit_requests_insert AFTER INSERT ON blood_requests
    BEGIN
      INSERT INTO audit_log (table_name, record_id, action, changed_by, details)
      VALUES ('blood_requests', NEW.request_id, 'INSERT',
              (SELECT username FROM _session WHERE id=1),
              'New ' || NEW.priority || ' request from ' || COALESCE(NEW.hospital_name,'-') || ' for ' || NEW.units || ' units of ' || NEW.blood_group);
    END;

    CREATE TRIGGER trg_audit_requests_update AFTER UPDATE OF status ON blood_requests
    BEGIN
      INSERT INTO audit_log (table_name, record_id, action, changed_by, details)
      VALUES ('blood_requests', NEW.request_id, 'UPDATE',
              (SELECT username FROM _session WHERE id=1),
              'Request ' || NEW.request_id || ' status: ' || OLD.status || ' → ' || NEW.status);
    END;

    -- HOSPITALS
    CREATE TRIGGER trg_audit_hospitals_insert AFTER INSERT ON hospitals
    BEGIN
      INSERT INTO audit_log (table_name, record_id, action, changed_by, details)
      VALUES ('hospitals', NEW.hospital_id, 'INSERT',
              (SELECT username FROM _session WHERE id=1),
              'Added hospital: ' || NEW.name);
    END;

    CREATE TRIGGER trg_audit_hospitals_delete AFTER DELETE ON hospitals
    BEGIN
      INSERT INTO audit_log (table_name, record_id, action, changed_by, details)
      VALUES ('hospitals', OLD.hospital_id, 'DELETE',
              (SELECT username FROM _session WHERE id=1),
              'Deleted hospital: ' || OLD.name);
    END;
    """)

    # ============================================================
    # SEED: Blood Compatibility Matrix (8 x 8 = 64 rows)
    # Real medical rules — universal donor O-, universal recipient AB+
    # ============================================================
    # donor → recipient: 1 = compatible, 0 = incompatible
    compat = [
        # O- (universal donor)
        ('O-','O-',1),('O-','O+',1),('O-','A-',1),('O-','A+',1),
        ('O-','B-',1),('O-','B+',1),('O-','AB-',1),('O-','AB+',1),
        # O+
        ('O+','O-',0),('O+','O+',1),('O+','A-',0),('O+','A+',1),
        ('O+','B-',0),('O+','B+',1),('O+','AB-',0),('O+','AB+',1),
        # A-
        ('A-','O-',0),('A-','O+',0),('A-','A-',1),('A-','A+',1),
        ('A-','B-',0),('A-','B+',0),('A-','AB-',1),('A-','AB+',1),
        # A+
        ('A+','O-',0),('A+','O+',0),('A+','A-',0),('A+','A+',1),
        ('A+','B-',0),('A+','B+',0),('A+','AB-',0),('A+','AB+',1),
        # B-
        ('B-','O-',0),('B-','O+',0),('B-','A-',0),('B-','A+',0),
        ('B-','B-',1),('B-','B+',1),('B-','AB-',1),('B-','AB+',1),
        # B+
        ('B+','O-',0),('B+','O+',0),('B+','A-',0),('B+','A+',0),
        ('B+','B-',0),('B+','B+',1),('B+','AB-',0),('B+','AB+',1),
        # AB-
        ('AB-','O-',0),('AB-','O+',0),('AB-','A-',0),('AB-','A+',0),
        ('AB-','B-',0),('AB-','B+',0),('AB-','AB-',1),('AB-','AB+',1),
        # AB+ (universal recipient — can only donate to AB+)
        ('AB+','O-',0),('AB+','O+',0),('AB+','A-',0),('AB+','A+',0),
        ('AB+','B-',0),('AB+','B+',0),('AB+','AB-',0),('AB+','AB+',1),
    ]
    c.executemany("INSERT INTO blood_compatibility VALUES (?,?,?)", compat)

    # ---- Sample data ----
    c.executemany("INSERT INTO users (username, password, full_name, role) VALUES (?,?,?,?)", [
        ("admin",  "admin123",  "Admin User",    "admin"),
        ("staff",  "staff123",  "Staff Member",  "staff"),
        ("doctor", "doctor123", "Dr. Smith",     "doctor"),
        ("donor",  "donor123",  "John Donor",    "donor"),
    ])

    c.executemany("INSERT INTO donors (donor_id, username, name, age, gender, blood_group, phone, email, city, medical_history, last_donation) VALUES (?,?,?,?,?,?,?,?,?,?,?)", [
        ("D0001","donor","Rahul Sharma",28,"Male","O+","9876543210","rahul@email.com","Mumbai","None","2025-12-15"),
        ("D0002",None,"Priya Patel",32,"Female","A+","9123456780","priya@email.com","Delhi","None","2026-02-10"),
        ("D0003",None,"Arjun Singh",25,"Male","B-","9988776655","arjun@email.com","Bangalore","None","2025-09-22"),
        ("D0004",None,"Sneha Reddy",29,"Female","AB-","9090909090","sneha@email.com","Mumbai","None",None),
        ("D0005",None,"Vikram Joshi",35,"Male","O-","9080706050","vikram@email.com","Pune","None","2026-01-05"),
    ])

    c.executemany("INSERT INTO hospitals (hospital_id, name, city, phone, contact_person) VALUES (?,?,?,?,?)", [
        ("H0001","Apollo Hospital","Mumbai","022-12345678","Dr. Mehta"),
        ("H0002","Fortis Hospital","Delhi","011-87654321","Dr. Roy"),
        ("H0003","Manipal Hospital","Bangalore","080-11223344","Dr. Iyer"),
        ("H0004","AIIMS","Delhi","011-26588500","Dr. Sharma"),
        ("H0005","Max Super Speciality","Saket, Delhi","011-26515050","Dr. Khanna"),
        ("H0006","Lilavati Hospital","Mumbai","022-26567777","Dr. Desai"),
        ("H0007","Kokilaben Dhirubhai Ambani","Mumbai","022-30999999","Dr. Bhatt"),
        ("H0008","Narayana Health","Bangalore","080-71222200","Dr. Shetty"),
        ("H0009","Christian Medical College","Vellore","0416-2281000","Dr. Thomas"),
        ("H0010","Tata Memorial Hospital","Mumbai","022-24177000","Dr. Banavali"),
        ("H0011","Medanta - The Medicity","Gurgaon","0124-4141414","Dr. Trehan"),
        ("H0012","Sir Ganga Ram Hospital","Delhi","011-25750000","Dr. Wig"),
        ("H0013","Ruby Hall Clinic","Pune","020-26163391","Dr. Joshi"),
        ("H0014","Sankara Nethralaya","Chennai","044-28271616","Dr. Badrinath"),
        ("H0015","Yashoda Hospitals","Hyderabad","040-45674567","Dr. Reddy"),
        ("H0016","KIMS Hospitals","Hyderabad","040-44885000","Dr. Rao"),
        ("H0017","Care Hospitals","Hyderabad","040-30418888","Dr. Krishna"),
        ("H0018","BLK Super Speciality","Delhi","011-30403040","Dr. Kapoor"),
        ("H0019","Wockhardt Hospital","Mumbai","022-67571000","Dr. Pinto"),
        ("H0020","Columbia Asia","Bangalore","080-39898969","Dr. Menon"),
    ])

    c.executemany("INSERT INTO blood_inventory (inventory_id, blood_group, component, units, collected_on, expires_on, source_donor) VALUES (?,?,?,?,?,?,?)", [
        ("B0001","O+","Whole Blood",12,"2026-04-15","2026-05-27","D0001"),
        ("B0002","A+","Whole Blood",8,"2026-04-20","2026-06-01","D0002"),
        ("B0003","B-","Plasma",3,"2026-03-10","2027-03-10","D0003"),
        ("B0004","AB-","Whole Blood",2,"2026-04-25","2026-06-06",None),
        ("B0005","O-","Whole Blood",4,"2026-05-01","2026-06-12","D0005"),
        ("B0006","A+","Platelets",5,"2026-05-05","2026-05-12","D0002"),
    ])

    c.executemany("INSERT INTO donations (donation_id, donor_id, blood_group, units, donation_date, camp_location, status, approved_by, approved_on) VALUES (?,?,?,?,?,?,?,?,?)", [
        ("DN0001","D0001","O+",1,"2025-12-15","City Hospital Camp","Approved","admin","2025-12-15"),
        ("DN0002","D0002","A+",1,"2026-02-10","College Drive","Approved","admin","2026-02-10"),
        ("DN0003","D0005","O-",1,"2026-01-05","Apollo Hospital","Approved","admin","2026-01-05"),
    ])

    c.executemany("INSERT INTO blood_requests (request_id, hospital_id, hospital_name, patient_name, blood_group, units, priority, status, request_date) VALUES (?,?,?,?,?,?,?,?,?)", [
        ("R0001","H0001","Apollo Hospital","Mr. Kumar","O+",2,"Normal","Pending","2026-05-09"),
        ("R0002","H0002","Fortis Hospital","Mrs. Verma","AB-",1,"Emergency","Pending","2026-05-10"),
    ])

    c.execute("INSERT INTO appointments (appointment_id, donor_id, appointment_date, appointment_time, status) VALUES (?,?,?,?,?)",
              ("A0001","D0001","2026-06-20","10:00","Scheduled"))

    c.executemany("INSERT INTO notifications (type, message, created_date) VALUES (?,?,?)", [
        ("alert","AB- stock is critically low (2 units)","2026-05-10"),
        ("info","Blood Donation Camp on 2026-06-15 at City Hospital","2026-05-08"),
        ("alert","Emergency request from Fortis Hospital — AB-","2026-05-10"),
    ])

    # Clear audit log entries created by seed inserts — start with a fresh trail
    c.execute("DELETE FROM audit_log")

    conn.commit()
    conn.close()
    print("✓ Database initialized with sample data")


# =============================================================
# HELPERS
# =============================================================
def next_id(conn, table, prefix, pad=4):
    n = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] + 1
    return f"{prefix}{str(n).zfill(pad)}"


def rows_to_list(rows):
    return [dict(r) for r in rows]


def today():
    return datetime.now().strftime("%Y-%m-%d")


# =============================================================
# API DISPATCHER
# =============================================================
def handle_api(action, method, params, body, current_user="system"):
    conn = get_conn()
    c = conn.cursor()
    # Set session user so audit triggers can capture WHO made the change
    try:
        conn.execute("UPDATE _session SET username=? WHERE id=1", (current_user,))
    except sqlite3.Error:
        pass
    try:
        # ---------- AUTH ----------
        if action == "login":
            r = c.execute("SELECT user_id, username, full_name, role FROM users WHERE username=? AND password=? AND role=?",
                          (body.get("username"), body.get("password"), body.get("role"))).fetchone()
            if r: return {"ok": True, "user": dict(r)}
            return {"ok": False, "error": "Invalid credentials"}, 401

        if action == "register":
            # Check if username already exists
            if c.execute("SELECT 1 FROM users WHERE username=?", (body["username"],)).fetchone():
                return {"ok": False, "error": "Username already taken"}, 400

            # Create user account (role=donor)
            c.execute("INSERT INTO users (username, password, full_name, role, email) VALUES (?,?,?,'donor',?)",
                      (body["username"], body["password"], body["name"], body.get("email")))

            # Create donor profile linked to user via username
            new_id = next_id(conn, "donors", "D")
            c.execute("""INSERT INTO donors (donor_id, username, name, age, gender, blood_group, phone, email, city, medical_history)
                         VALUES (?,?,?,?,?,?,?,?,?,?)""",
                      (new_id, body["username"], body["name"], body["age"], body["gender"], body["blood_group"],
                       body["phone"], body.get("email"), body.get("city"), body.get("medical_history") or "None"))

            # Notification for admin/staff
            msg = f"New donor registered: {body['name']} ({body['blood_group']}) — ID {new_id}"
            c.execute("INSERT INTO notifications (type, message, created_date) VALUES ('info', ?, date('now'))", (msg,))

            conn.commit()
            return {"ok": True, "donor_id": new_id}

        if action == "changePassword":
            r = c.execute("SELECT password FROM users WHERE username=?", (body["username"],)).fetchone()
            if not r or r["password"] != body["old"]:
                return {"ok": False, "error": "Wrong current password"}, 400
            c.execute("UPDATE users SET password=? WHERE username=?", (body["new"], body["username"]))
            conn.commit()
            return {"ok": True}

        # ---------- DASHBOARD ----------
        if action == "dashboard":
            total_donors = c.execute("SELECT COUNT(*) FROM donors").fetchone()[0]
            total_units = c.execute("SELECT IFNULL(SUM(units),0) FROM blood_inventory WHERE expires_on >= date('now')").fetchone()[0]
            pending = c.execute("SELECT COUNT(*) FROM blood_requests WHERE status='Pending'").fetchone()[0]
            emergency = c.execute("SELECT COUNT(*) FROM blood_requests WHERE priority='Emergency' AND status='Pending'").fetchone()[0]
            stock = rows_to_list(c.execute("SELECT * FROM v_stock_summary").fetchall())
            low = rows_to_list(c.execute("SELECT * FROM v_low_stock").fetchall())
            recent = rows_to_list(c.execute("SELECT * FROM blood_requests ORDER BY request_date DESC LIMIT 5").fetchall())
            return {
                "totalDonors": total_donors, "totalUnits": total_units,
                "pending": pending, "emergency": emergency,
                "stock": stock, "low": low, "recent": recent
            }

        # ---------- DONORS ----------
        if action == "donors.list":
            q = params.get("q", [""])[0]
            g = params.get("group", [""])[0]
            sql = "SELECT * FROM donors WHERE 1=1"
            args = []
            if q:
                sql += " AND (name LIKE ? OR city LIKE ?)"
                args += [f"%{q}%", f"%{q}%"]
            if g:
                sql += " AND blood_group=?"
                args.append(g)
            sql += " ORDER BY donor_id"
            return rows_to_list(c.execute(sql, args).fetchall())

        if action == "donors.save":
            last = body.get("last_donation") or None
            if body.get("donor_id"):
                c.execute("""UPDATE donors SET name=?, age=?, gender=?, blood_group=?, phone=?, email=?, city=?, medical_history=?, last_donation=? WHERE donor_id=?""",
                          (body["name"], body["age"], body["gender"], body["blood_group"],
                           body["phone"], body.get("email"), body.get("city"),
                           body.get("medical_history"), last, body["donor_id"]))
            else:
                new_id = next_id(conn, "donors", "D")
                c.execute("""INSERT INTO donors (donor_id, name, age, gender, blood_group, phone, email, city, medical_history, last_donation) VALUES (?,?,?,?,?,?,?,?,?,?)""",
                          (new_id, body["name"], body["age"], body["gender"], body["blood_group"],
                           body["phone"], body.get("email"), body.get("city"),
                           body.get("medical_history"), last))
            conn.commit()
            return {"ok": True}

        if action == "donors.delete":
            c.execute("DELETE FROM donors WHERE donor_id=?", (params["id"][0],))
            conn.commit()
            return {"ok": True}

        if action == "donors.myProfile":
            # Returns donor record for a logged-in user (matched by username)
            username = params.get("username", [""])[0]
            r = c.execute("SELECT * FROM donors WHERE username=?", (username,)).fetchone()
            return dict(r) if r else {}

        # ---------- INVENTORY ----------
        if action == "inventory.list":
            rs = c.execute("""SELECT *,
                              CASE WHEN expires_on < date('now') THEN 1 ELSE 0 END AS expired,
                              CAST(julianday(expires_on) - julianday('now') AS INT) AS days_left
                              FROM blood_inventory ORDER BY expires_on""").fetchall()
            return rows_to_list(rs)

        if action == "inventory.save":
            if body.get("inventory_id"):
                c.execute("UPDATE blood_inventory SET blood_group=?, component=?, units=?, collected_on=?, expires_on=? WHERE inventory_id=?",
                          (body["blood_group"], body["component"], body["units"],
                           body["collected_on"], body["expires_on"], body["inventory_id"]))
            else:
                new_id = next_id(conn, "blood_inventory", "B")
                c.execute("INSERT INTO blood_inventory (inventory_id, blood_group, component, units, collected_on, expires_on) VALUES (?,?,?,?,?,?)",
                          (new_id, body["blood_group"], body["component"], body["units"],
                           body["collected_on"], body["expires_on"]))
            conn.commit()
            return {"ok": True}

        if action == "inventory.delete":
            c.execute("DELETE FROM blood_inventory WHERE inventory_id=?", (params["id"][0],))
            conn.commit()
            return {"ok": True}

        # ---------- DONATIONS ----------
        if action == "donations.list":
            rs = c.execute("""SELECT dn.*, d.name AS donor_name
                              FROM donations dn JOIN donors d ON dn.donor_id=d.donor_id
                              ORDER BY
                                CASE dn.status WHEN 'Pending' THEN 1 WHEN 'Approved' THEN 2 ELSE 3 END,
                                donation_date DESC""").fetchall()
            return rows_to_list(rs)

        if action == "donations.myList":
            # Returns donations only for the logged-in donor
            username = params.get("username", [""])[0]
            rs = c.execute("""SELECT dn.*, d.name AS donor_name
                              FROM donations dn JOIN donors d ON dn.donor_id=d.donor_id
                              WHERE d.username=?
                              ORDER BY donation_date DESC""", (username,)).fetchall()
            return rows_to_list(rs)

        if action == "donations.save":
            new_id = next_id(conn, "donations", "DN")
            # Recorded as Pending — no inventory/donor changes yet
            c.execute("INSERT INTO donations (donation_id, donor_id, blood_group, units, donation_date, camp_location, status) VALUES (?,?,?,?,?,?,'Pending')",
                      (new_id, body["donor_id"], body["blood_group"], body["units"],
                       body["donation_date"], body.get("camp_location")))
            # Notify donor (if they have a username)
            donor = c.execute("SELECT name, username FROM donors WHERE donor_id=?", (body["donor_id"],)).fetchone()
            if donor and donor["username"]:
                msg = f"Donation {new_id} recorded — awaiting approval"
                c.execute("INSERT INTO notifications (type, message, created_date) VALUES ('info', ?, date('now'))", (msg,))
            conn.commit()
            return {"ok": True, "donation_id": new_id}

        if action == "donations.approve":
            don = c.execute("SELECT * FROM donations WHERE donation_id=?", (body["donation_id"],)).fetchone()
            if not don:
                return {"ok": False, "error": "Donation not found"}, 404
            if don["status"] != "Pending":
                return {"ok": False, "error": f"Already {don['status']}"}, 400

            # Mark approved
            c.execute("UPDATE donations SET status='Approved', approved_by=?, approved_on=date('now') WHERE donation_id=?",
                      (body.get("approved_by", "admin"), body["donation_id"]))

            # Now apply side-effects: update donor last_donation + add to inventory with source_donor
            c.execute("UPDATE donors SET last_donation=? WHERE donor_id=?",
                      (don["donation_date"], don["donor_id"]))
            inv_id = next_id(conn, "blood_inventory", "B")
            exp_date = (datetime.strptime(don["donation_date"], "%Y-%m-%d") + timedelta(days=42)).strftime("%Y-%m-%d")
            c.execute("INSERT INTO blood_inventory (inventory_id, blood_group, component, units, collected_on, expires_on, source_donor) VALUES (?,?,?,?,?,?,?)",
                      (inv_id, don["blood_group"], "Whole Blood", don["units"], don["donation_date"], exp_date, don["donor_id"]))

            # Notify donor
            msg = f"Donation {don['donation_id']} approved! Your receipt is ready."
            c.execute("INSERT INTO notifications (type, message, created_date) VALUES ('info', ?, date('now'))", (msg,))

            conn.commit()
            return {"ok": True}

        if action == "donations.reject":
            don = c.execute("SELECT * FROM donations WHERE donation_id=?", (body["donation_id"],)).fetchone()
            if not don:
                return {"ok": False, "error": "Donation not found"}, 404
            if don["status"] != "Pending":
                return {"ok": False, "error": f"Already {don['status']}"}, 400
            c.execute("UPDATE donations SET status='Rejected', approved_by=?, approved_on=date('now') WHERE donation_id=?",
                      (body.get("approved_by", "admin"), body["donation_id"]))
            msg = f"Donation {don['donation_id']} rejected"
            c.execute("INSERT INTO notifications (type, message, created_date) VALUES ('alert', ?, date('now'))", (msg,))
            conn.commit()
            return {"ok": True}

        if action == "donations.receipt":
            r = c.execute("""SELECT dn.*, d.name AS donor_name FROM donations dn
                             JOIN donors d ON dn.donor_id=d.donor_id WHERE donation_id=?""",
                          (params["id"][0],)).fetchone()
            if not r:
                return {"error": "Not found"}, 404
            d = dict(r)
            # Only approved donations can be shown as receipts (donor-side check)
            if params.get("requireApproved", ["0"])[0] == "1" and d["status"] != "Approved":
                return {"error": "Receipt not available — donation not approved yet", "status": d["status"]}, 403
            return d

        # ---------- APPOINTMENTS ----------
        if action == "appointments.list":
            rs = c.execute("""SELECT a.*, d.name AS donor_name FROM appointments a
                              JOIN donors d ON a.donor_id=d.donor_id ORDER BY appointment_date""").fetchall()
            return rows_to_list(rs)

        if action == "appointments.save":
            new_id = next_id(conn, "appointments", "A")
            c.execute("INSERT INTO appointments (appointment_id, donor_id, appointment_date, appointment_time, status) VALUES (?,?,?,?,'Scheduled')",
                      (new_id, body["donor_id"], body["appointment_date"], body["appointment_time"]))
            # Notify staff
            donor = c.execute("SELECT name FROM donors WHERE donor_id=?", (body["donor_id"],)).fetchone()
            msg = f"New appointment {new_id}: {donor['name']} on {body['appointment_date']} at {body['appointment_time']}"
            c.execute("INSERT INTO notifications (type, message, created_date) VALUES ('info', ?, date('now'))", (msg,))
            conn.commit()
            return {"ok": True, "appointment_id": new_id}

        if action == "appointments.myList":
            # Appointments for a logged-in donor (by username)
            username = params.get("username", [""])[0]
            rs = c.execute("""SELECT a.*, d.name AS donor_name
                              FROM appointments a JOIN donors d ON a.donor_id=d.donor_id
                              WHERE d.username=?
                              ORDER BY a.appointment_date""", (username,)).fetchall()
            return rows_to_list(rs)

        if action == "appointments.cancel":
            # Allow donor (or staff) to cancel a scheduled appointment
            c.execute("UPDATE appointments SET status='Cancelled' WHERE appointment_id=?", (body["appointment_id"],))
            conn.commit()
            return {"ok": True}

        # ---------- REQUESTS ----------
        if action == "requests.list":
            rs = c.execute("""SELECT * FROM blood_requests
                              ORDER BY CASE priority WHEN 'Emergency' THEN 1 WHEN 'Urgent' THEN 2 ELSE 3 END,
                                       request_date DESC""").fetchall()
            return rows_to_list(rs)

        if action == "requests.save":
            new_id = next_id(conn, "blood_requests", "R")
            h = c.execute("SELECT hospital_id FROM hospitals WHERE name=?", (body["hospital_name"],)).fetchone()
            hid = h["hospital_id"] if h else None
            c.execute("""INSERT INTO blood_requests (request_id, hospital_id, hospital_name, patient_name, blood_group, units, priority, status, request_date)
                         VALUES (?,?,?,?,?,?,?,'Pending',date('now'))""",
                      (new_id, hid, body["hospital_name"], body["patient_name"],
                       body["blood_group"], body["units"], body["priority"]))
            if body["priority"] == "Emergency":
                msg = f"Emergency request from {body['hospital_name']} — {body['blood_group']}"
                c.execute("INSERT INTO notifications (type, message, created_date) VALUES ('alert', ?, date('now'))", (msg,))
            conn.commit()
            return {"ok": True, "request_id": new_id}

        if action == "requests.update":
            status = body["status"]
            if status == "Issued":
                req = c.execute("SELECT * FROM blood_requests WHERE request_id=?", (body["request_id"],)).fetchone()
                needed = req["units"]
                stocks = c.execute("SELECT * FROM blood_inventory WHERE blood_group=? AND expires_on >= date('now') ORDER BY expires_on",
                                   (req["blood_group"],)).fetchall()

                if sum(s["units"] for s in stocks) < needed:
                    return {"ok": False, "error": f"Not enough stock — need {needed}, have {sum(s['units'] for s in stocks)} units"}, 400

                # Create recipient record (Feature 5)
                rec_id = next_id(conn, "recipients", "RC")
                c.execute("""INSERT INTO recipients (recipient_id, request_id, patient_name, hospital_name, blood_group, total_units, issued_on, issued_by)
                             VALUES (?,?,?,?,?,?,date('now'),?)""",
                          (rec_id, req["request_id"], req["patient_name"], req["hospital_name"],
                           req["blood_group"], req["units"], current_user))

                # FIFO deduction + log each source donor in recipient_sources
                for s in stocks:
                    if needed <= 0: break
                    take = min(needed, s["units"])
                    # Link recipient → source inventory/donor
                    c.execute("""INSERT INTO recipient_sources (recipient_id, donor_id, inventory_id, units_used)
                                 VALUES (?,?,?,?)""",
                              (rec_id, s["source_donor"], s["inventory_id"], take))

                    new_units = s["units"] - take
                    if new_units > 0:
                        c.execute("UPDATE blood_inventory SET units=? WHERE inventory_id=?", (new_units, s["inventory_id"]))
                    else:
                        c.execute("DELETE FROM blood_inventory WHERE inventory_id=?", (s["inventory_id"],))
                    needed -= take

            c.execute("UPDATE blood_requests SET status=? WHERE request_id=?", (status, body["request_id"]))
            conn.commit()
            return {"ok": True}

        # ---------- HOSPITALS ----------
        if action == "hospitals.list":
            rs = c.execute("""SELECT h.*, (SELECT COUNT(*) FROM blood_requests r WHERE r.hospital_id=h.hospital_id) AS request_count
                              FROM hospitals h ORDER BY hospital_id""").fetchall()
            return rows_to_list(rs)

        if action == "hospitals.save":
            if body.get("hospital_id"):
                c.execute("UPDATE hospitals SET name=?, city=?, phone=?, contact_person=? WHERE hospital_id=?",
                          (body["name"], body["city"], body["phone"], body["contact_person"], body["hospital_id"]))
            else:
                new_id = next_id(conn, "hospitals", "H")
                c.execute("INSERT INTO hospitals (hospital_id, name, city, phone, contact_person) VALUES (?,?,?,?,?)",
                          (new_id, body["name"], body["city"], body["phone"], body["contact_person"]))
            conn.commit()
            return {"ok": True}

        if action == "hospitals.delete":
            c.execute("DELETE FROM hospitals WHERE hospital_id=?", (params["id"][0],))
            conn.commit()
            return {"ok": True}

        # ---------- SEARCH ----------
        if action == "search":
            q = params.get("q", [""])[0]
            type_ = params.get("type", ["all"])[0]
            like = f"%{q}%"
            out = {}
            if type_ in ("all", "donors"):
                out["donors"] = rows_to_list(c.execute(
                    "SELECT * FROM donors WHERE name LIKE ? OR city LIKE ? OR blood_group LIKE ?",
                    (like, like, like)).fetchall())
            if type_ in ("all", "inventory"):
                out["inventory"] = rows_to_list(c.execute(
                    "SELECT * FROM blood_inventory WHERE blood_group LIKE ? OR component LIKE ?",
                    (like, like)).fetchall())
            if type_ in ("all", "hospitals"):
                out["hospitals"] = rows_to_list(c.execute(
                    "SELECT * FROM hospitals WHERE name LIKE ? OR city LIKE ?",
                    (like, like)).fetchall())
            if type_ == "expired":
                out["expired"] = rows_to_list(c.execute("SELECT * FROM v_expired_stock").fetchall())
            return out

        # ---------- REPORTS ----------
        if action == "reports":
            monthly = rows_to_list(c.execute(
                "SELECT strftime('%Y-%m', donation_date) AS month, SUM(units) AS units FROM donations GROUP BY month ORDER BY month DESC").fetchall())
            groups = ["A+","A-","B+","B-","AB+","AB-","O+","O-"]
            by_group = []
            for g in groups:
                dc = c.execute("SELECT COUNT(*) FROM donors WHERE blood_group=?", (g,)).fetchone()[0]
                u = c.execute("SELECT IFNULL(SUM(units),0) FROM blood_inventory WHERE blood_group=? AND expires_on>=date('now')", (g,)).fetchone()[0]
                by_group.append({"blood_group": g, "donor_count": dc, "units": u})
            expired = rows_to_list(c.execute("SELECT * FROM v_expired_stock").fetchall())
            totals = {
                "donors": c.execute("SELECT COUNT(*) FROM donors").fetchone()[0],
                "donations": c.execute("SELECT COUNT(*) FROM donations").fetchone()[0],
                "expired": c.execute("SELECT IFNULL(SUM(units),0) FROM v_expired_stock").fetchone()[0],
            }
            most_needed = sorted(by_group, key=lambda x: x["units"])[0]
            return {"monthly": monthly, "byGroup": by_group, "expired": expired, "totals": totals, "mostNeeded": most_needed}

        # ---------- NOTIFICATIONS ----------
        if action == "notifications.list":
            return rows_to_list(c.execute("SELECT * FROM notifications ORDER BY notif_id DESC").fetchall())

        if action == "notifications.save":
            c.execute("INSERT INTO notifications (type, message, created_date) VALUES (?,?,date('now'))",
                      (body["type"], body["message"]))
            conn.commit()
            return {"ok": True}

        # ---------- EMERGENCY ----------
        if action == "emergency":
            g = params.get("group", [""])[0]
            city = params.get("city", [""])[0]
            requests_list = rows_to_list(c.execute("SELECT * FROM blood_requests WHERE priority='Emergency'").fetchall())
            if not g:
                return {"stock": 0, "donors": [], "requests": requests_list}
            stock = c.execute("SELECT IFNULL(SUM(units),0) FROM blood_inventory WHERE blood_group=? AND expires_on>=date('now')", (g,)).fetchone()[0]
            sql = """SELECT * FROM donors WHERE blood_group=?
                     AND (last_donation IS NULL OR CAST(julianday('now') - julianday(last_donation) AS INT) >= 90)"""
            args = [g]
            if city:
                sql += " AND city LIKE ?"
                args.append(f"%{city}%")
            donors = rows_to_list(c.execute(sql, args).fetchall())
            return {"stock": stock, "donors": donors, "requests": requests_list}

        # ---------- DATABASE / SQL INSPECTOR ----------
        if action == "sql.tables":
            tables = c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").fetchall()
            result = []
            for t in tables:
                name = t["name"]
                cols = c.execute(f"PRAGMA table_info({name})").fetchall()
                fks = c.execute(f"PRAGMA foreign_key_list({name})").fetchall()
                count = c.execute(f"SELECT COUNT(*) FROM {name}").fetchone()[0]
                result.append({
                    "name": name,
                    "row_count": count,
                    "columns": [dict(x) for x in cols],
                    "foreign_keys": [dict(x) for x in fks],
                })
            return result

        if action == "sql.views":
            views = c.execute("SELECT name, sql FROM sqlite_master WHERE type='view' ORDER BY name").fetchall()
            return [dict(v) for v in views]

        if action == "sql.triggers":
            trigs = c.execute("SELECT name, tbl_name, sql FROM sqlite_master WHERE type='trigger' ORDER BY name").fetchall()
            return [dict(t) for t in trigs]

        if action == "sql.execute":
            q = (body.get("query", "") or "").strip().rstrip(";")
            if not q:
                return {"ok": False, "error": "Empty query"}
            upper = q.upper()
            # Whitelist: SELECT or WITH only (read-only)
            if not (upper.startswith("SELECT") or upper.startswith("WITH")):
                return {"ok": False, "error": "Only SELECT / WITH queries are allowed (read-only console)"}
            # Reject any data-modifying keywords as extra safety
            forbidden = ["INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "CREATE",
                         "TRUNCATE", "ATTACH", "DETACH", "REPLACE", "PRAGMA "]
            for kw in forbidden:
                if kw in upper:
                    return {"ok": False, "error": f"Forbidden keyword: {kw.strip()}"}
            try:
                # Cap to 200 rows for safety
                if " LIMIT " not in upper:
                    q += " LIMIT 200"
                start = datetime.now()
                rows = c.execute(q).fetchall()
                elapsed = (datetime.now() - start).total_seconds() * 1000
                cols = [d[0] for d in c.description] if c.description else []
                return {
                    "ok": True,
                    "columns": cols,
                    "rows": [dict(r) for r in rows],
                    "row_count": len(rows),
                    "elapsed_ms": round(elapsed, 2),
                }
            except sqlite3.Error as e:
                return {"ok": False, "error": str(e)}

        if action == "sql.examples":
            return [
                # --- Basic SELECTs ---
                {"category": "Basic", "title": "All donors",
                 "sql": "SELECT donor_id, name, blood_group, city, phone FROM donors ORDER BY donor_id"},
                {"category": "Basic", "title": "All blood stock currently valid",
                 "sql": "SELECT * FROM blood_inventory WHERE expires_on >= date('now') ORDER BY expires_on"},

                # --- Filtering ---
                {"category": "WHERE / Filter", "title": "Donors from Mumbai",
                 "sql": "SELECT donor_id, name, blood_group, phone FROM donors WHERE city = 'Mumbai'"},
                {"category": "WHERE / Filter", "title": "Emergency pending requests",
                 "sql": "SELECT request_id, hospital_name, blood_group, units FROM blood_requests WHERE priority='Emergency' AND status='Pending'"},

                # --- Aggregation ---
                {"category": "GROUP BY / Aggregation", "title": "Total stock per blood group",
                 "sql": "SELECT blood_group, SUM(units) AS total_units FROM blood_inventory WHERE expires_on >= date('now') GROUP BY blood_group ORDER BY total_units DESC"},
                {"category": "GROUP BY / Aggregation", "title": "Donor count per blood group",
                 "sql": "SELECT blood_group, COUNT(*) AS donor_count FROM donors GROUP BY blood_group ORDER BY donor_count DESC"},
                {"category": "GROUP BY / Aggregation", "title": "Donations per month",
                 "sql": "SELECT strftime('%Y-%m', donation_date) AS month, COUNT(*) AS donations, SUM(units) AS total_units FROM donations WHERE status='Approved' GROUP BY month ORDER BY month DESC"},

                # --- JOINs ---
                {"category": "JOIN", "title": "Donations with donor details (INNER JOIN)",
                 "sql": "SELECT dn.donation_id, d.name AS donor_name, dn.blood_group, dn.units, dn.donation_date, dn.status FROM donations dn INNER JOIN donors d ON dn.donor_id = d.donor_id ORDER BY donation_date DESC"},
                {"category": "JOIN", "title": "Hospitals with request count (LEFT JOIN + GROUP BY)",
                 "sql": "SELECT h.hospital_id, h.name, h.city, COUNT(r.request_id) AS total_requests FROM hospitals h LEFT JOIN blood_requests r ON h.hospital_id = r.hospital_id GROUP BY h.hospital_id ORDER BY total_requests DESC"},

                # --- Subquery ---
                {"category": "Subquery", "title": "Donors who have donated at least once",
                 "sql": "SELECT donor_id, name, blood_group FROM donors WHERE donor_id IN (SELECT DISTINCT donor_id FROM donations WHERE status='Approved')"},
                {"category": "Subquery", "title": "Donors who have NEVER donated",
                 "sql": "SELECT donor_id, name, blood_group, city FROM donors WHERE donor_id NOT IN (SELECT donor_id FROM donations)"},
                {"category": "Subquery", "title": "Blood groups below average stock",
                 "sql": "SELECT blood_group, SUM(units) AS units FROM blood_inventory WHERE expires_on >= date('now') GROUP BY blood_group HAVING SUM(units) < (SELECT AVG(units) FROM blood_inventory)"},

                # --- Views ---
                {"category": "VIEW", "title": "v_stock_summary — total stock by group",
                 "sql": "SELECT * FROM v_stock_summary"},
                {"category": "VIEW", "title": "v_eligible_donors — donors past 90-day window",
                 "sql": "SELECT * FROM v_eligible_donors"},
                {"category": "VIEW", "title": "v_low_stock — groups with < 5 units",
                 "sql": "SELECT * FROM v_low_stock"},
                {"category": "VIEW", "title": "v_expired_stock — units past expiry",
                 "sql": "SELECT * FROM v_expired_stock"},

                # --- Analytics ---
                {"category": "Analytics", "title": "Top 3 most active donors",
                 "sql": "SELECT d.donor_id, d.name, COUNT(dn.donation_id) AS donations, SUM(dn.units) AS total_units FROM donors d JOIN donations dn ON d.donor_id = dn.donor_id WHERE dn.status='Approved' GROUP BY d.donor_id ORDER BY donations DESC LIMIT 3"},
                {"category": "Analytics", "title": "Approved vs Pending vs Rejected donations",
                 "sql": "SELECT status, COUNT(*) AS count FROM donations GROUP BY status"},
                {"category": "Analytics", "title": "Stock expiring in the next 14 days",
                 "sql": "SELECT inventory_id, blood_group, component, units, expires_on, CAST(julianday(expires_on) - julianday('now') AS INT) AS days_left FROM blood_inventory WHERE expires_on >= date('now') AND CAST(julianday(expires_on) - julianday('now') AS INT) <= 14 ORDER BY days_left"},
            ]

        # ============================================================
        # FEATURE 1: AUDIT LOG
        # ============================================================
        if action == "audit.list":
            tbl = params.get("table", [""])[0]
            user = params.get("user", [""])[0]
            sql = "SELECT * FROM audit_log WHERE 1=1"
            args = []
            if tbl:
                sql += " AND table_name=?"; args.append(tbl)
            if user:
                sql += " AND changed_by=?"; args.append(user)
            sql += " ORDER BY log_id DESC LIMIT 500"
            return rows_to_list(c.execute(sql, args).fetchall())

        if action == "audit.stats":
            # Summary stats for dashboard chip
            total = c.execute("SELECT COUNT(*) FROM audit_log").fetchone()[0]
            by_table = rows_to_list(c.execute(
                "SELECT table_name, COUNT(*) AS c FROM audit_log GROUP BY table_name ORDER BY c DESC").fetchall())
            by_user = rows_to_list(c.execute(
                "SELECT changed_by, COUNT(*) AS c FROM audit_log GROUP BY changed_by ORDER BY c DESC").fetchall())
            return {"total": total, "by_table": by_table, "by_user": by_user}

        # ============================================================
        # FEATURE 3: BLOOD COMPATIBILITY MATRIX
        # ============================================================
        if action == "compatibility.list":
            return rows_to_list(c.execute(
                "SELECT * FROM blood_compatibility ORDER BY donor_group, recipient_group").fetchall())

        if action == "compatibility.check":
            donor = params.get("donor", [""])[0]
            recipient = params.get("recipient", [""])[0]
            r = c.execute("SELECT is_compatible FROM blood_compatibility WHERE donor_group=? AND recipient_group=?",
                          (donor, recipient)).fetchone()
            return {"donor": donor, "recipient": recipient,
                    "is_compatible": bool(r["is_compatible"]) if r else False}

        if action == "compatibility.donors_for":
            # Which donor groups can give to this recipient
            recipient = params.get("group", [""])[0]
            rs = c.execute("""SELECT donor_group FROM blood_compatibility
                              WHERE recipient_group=? AND is_compatible=1
                              ORDER BY donor_group""", (recipient,)).fetchall()
            return [r["donor_group"] for r in rs]

        if action == "compatibility.recipients_for":
            # Which recipient groups can receive from this donor
            donor = params.get("group", [""])[0]
            rs = c.execute("""SELECT recipient_group FROM blood_compatibility
                              WHERE donor_group=? AND is_compatible=1
                              ORDER BY recipient_group""", (donor,)).fetchall()
            return [r["recipient_group"] for r in rs]

        # ============================================================
        # FEATURE 5: RECIPIENTS / TRANSFUSION TRACKING
        # ============================================================
        if action == "recipients.list":
            rs = c.execute("""SELECT r.*,
                                (SELECT COUNT(*) FROM recipient_sources s WHERE s.recipient_id=r.recipient_id) AS source_count
                              FROM recipients r ORDER BY r.issued_on DESC, r.recipient_id DESC""").fetchall()
            return rows_to_list(rs)

        if action == "recipients.trace":
            # Show full trace: recipient → source donors
            rid = params.get("id", [""])[0]
            rec = c.execute("SELECT * FROM recipients WHERE recipient_id=?", (rid,)).fetchone()
            if not rec:
                return {"error": "Recipient not found"}, 404
            sources = rows_to_list(c.execute("""
                SELECT s.*, d.name AS donor_name, d.blood_group AS donor_blood_group, d.city AS donor_city
                FROM recipient_sources s
                LEFT JOIN donors d ON s.donor_id=d.donor_id
                WHERE s.recipient_id=?""", (rid,)).fetchall())
            return {"recipient": dict(rec), "sources": sources}

        return {"error": f"Unknown action: {action}"}, 404
    finally:
        conn.close()


# =============================================================
# HTTP HANDLER
# =============================================================
class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print(f"[{datetime.now().strftime('%H:%M:%S')}] {fmt % args}")

    def _send(self, status, data, ctype="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Username")
        if isinstance(data, (dict, list)):
            data = json.dumps(data).encode()
        elif isinstance(data, str):
            data = data.encode()
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self._send(200, b"")

    def _handle_request(self, method):
        parsed = urlparse(self.path)
        path = parsed.path
        params = parse_qs(parsed.query)

        # API
        if path == "/api":
            action = params.get("action", [""])[0]
            body = {}
            length = int(self.headers.get("Content-Length", 0))
            if length:
                try:
                    body = json.loads(self.rfile.read(length).decode())
                except json.JSONDecodeError:
                    body = {}
            try:
                current_user = self.headers.get("X-Username", "system")
                result = handle_api(action, method, params, body, current_user=current_user)
                status = 200
                if isinstance(result, tuple):
                    result, status = result
                self._send(status, result)
            except Exception as e:
                import traceback
                traceback.print_exc()
                self._send(500, {"error": str(e)})
            return

        # Static files
        if path == "/" or path == "":
            path = "/index.html"
        file_path = os.path.join(STATIC_DIR, path.lstrip("/"))
        if not os.path.isfile(file_path):
            self._send(404, "Not found", "text/plain")
            return
        ctype_map = {
            ".html": "text/html",
            ".css": "text/css",
            ".js": "application/javascript",
            ".json": "application/json",
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".svg": "image/svg+xml",
        }
        ext = os.path.splitext(file_path)[1]
        ctype = ctype_map.get(ext, "text/plain")
        with open(file_path, "rb") as f:
            data = f.read()
        self._send(200, data, ctype)

    def do_GET(self):    self._handle_request("GET")
    def do_POST(self):   self._handle_request("POST")
    def do_PUT(self):    self._handle_request("PUT")
    def do_DELETE(self): self._handle_request("DELETE")


# =============================================================
# MAIN
# =============================================================
if __name__ == "__main__":
    init_db()
    print(f"\n🩸 LifeDrop Blood Bank running at http://{HOST}:{PORT}")
    print(f"   Login: admin / admin123 (or staff / doctor / donor)")
    print(f"   Press Ctrl+C to stop\n")
    try:
        HTTPServer((HOST, PORT), Handler).serve_forever()
    except KeyboardInterrupt:
        print("\n👋 Server stopped.")
