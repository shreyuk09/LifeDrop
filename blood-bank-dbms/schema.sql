-- ============================================================
-- LifeDrop — Blood Bank Management System
-- DBMS Mini Project — SQL Schema
-- ============================================================

CREATE DATABASE IF NOT EXISTS lifedrop_blood_bank;
USE lifedrop_blood_bank;

-- ============================================================
-- 1. USERS (Login & Roles)
-- ============================================================
CREATE TABLE users (
    user_id      INT AUTO_INCREMENT PRIMARY KEY,
    username     VARCHAR(50) UNIQUE NOT NULL,
    password     VARCHAR(255) NOT NULL,
    full_name    VARCHAR(100) NOT NULL,
    role         ENUM('admin','staff','doctor','donor') NOT NULL,
    email        VARCHAR(100),
    created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================================
-- 2. DONORS
-- ============================================================
CREATE TABLE donors (
    donor_id        VARCHAR(10) PRIMARY KEY,
    user_id         INT,
    name            VARCHAR(100) NOT NULL,
    age             INT CHECK (age BETWEEN 18 AND 65),
    gender          ENUM('Male','Female','Other') NOT NULL,
    blood_group     ENUM('A+','A-','B+','B-','AB+','AB-','O+','O-') NOT NULL,
    phone           VARCHAR(15) NOT NULL,
    email           VARCHAR(100),
    city            VARCHAR(50),
    address         TEXT,
    medical_history TEXT,
    last_donation   DATE,
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE SET NULL
);

-- ============================================================
-- 3. HOSPITALS
-- ============================================================
CREATE TABLE hospitals (
    hospital_id   VARCHAR(10) PRIMARY KEY,
    name          VARCHAR(150) NOT NULL,
    city          VARCHAR(50),
    address       TEXT,
    phone         VARCHAR(20),
    contact_person VARCHAR(100),
    created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================================
-- 4. BLOOD INVENTORY
-- ============================================================
CREATE TABLE blood_inventory (
    inventory_id  VARCHAR(10) PRIMARY KEY,
    blood_group   ENUM('A+','A-','B+','B-','AB+','AB-','O+','O-') NOT NULL,
    component     ENUM('Whole Blood','Plasma','Platelets','RBC') DEFAULT 'Whole Blood',
    units         INT NOT NULL CHECK (units >= 0),
    collected_on  DATE NOT NULL,
    expires_on    DATE NOT NULL,
    source_donor  VARCHAR(10),
    FOREIGN KEY (source_donor) REFERENCES donors(donor_id) ON DELETE SET NULL
);

-- ============================================================
-- 5. DONATIONS
-- ============================================================
CREATE TABLE donations (
    donation_id   VARCHAR(10) PRIMARY KEY,
    donor_id      VARCHAR(10) NOT NULL,
    blood_group   ENUM('A+','A-','B+','B-','AB+','AB-','O+','O-') NOT NULL,
    units         INT DEFAULT 1,
    donation_date DATE NOT NULL,
    camp_location VARCHAR(150),
    notes         TEXT,
    FOREIGN KEY (donor_id) REFERENCES donors(donor_id) ON DELETE CASCADE
);

-- ============================================================
-- 6. APPOINTMENTS
-- ============================================================
CREATE TABLE appointments (
    appointment_id VARCHAR(10) PRIMARY KEY,
    donor_id       VARCHAR(10) NOT NULL,
    appointment_date DATE NOT NULL,
    appointment_time TIME NOT NULL,
    status         ENUM('Scheduled','Completed','Cancelled') DEFAULT 'Scheduled',
    FOREIGN KEY (donor_id) REFERENCES donors(donor_id) ON DELETE CASCADE
);

-- ============================================================
-- 7. BLOOD REQUESTS
-- ============================================================
CREATE TABLE blood_requests (
    request_id    VARCHAR(10) PRIMARY KEY,
    hospital_id   VARCHAR(10),
    patient_name  VARCHAR(100) NOT NULL,
    blood_group   ENUM('A+','A-','B+','B-','AB+','AB-','O+','O-') NOT NULL,
    units         INT NOT NULL,
    priority      ENUM('Normal','Urgent','Emergency') DEFAULT 'Normal',
    status        ENUM('Pending','Approved','Rejected','Issued') DEFAULT 'Pending',
    request_date  DATE NOT NULL,
    issued_date   DATE,
    FOREIGN KEY (hospital_id) REFERENCES hospitals(hospital_id) ON DELETE SET NULL
);

-- ============================================================
-- 8. NOTIFICATIONS
-- ============================================================
CREATE TABLE notifications (
    notif_id      INT AUTO_INCREMENT PRIMARY KEY,
    type          ENUM('info','alert') DEFAULT 'info',
    message       TEXT NOT NULL,
    created_date  DATE NOT NULL,
    target_role   ENUM('all','admin','staff','doctor','donor') DEFAULT 'all'
);

-- ============================================================
-- VIEWS for reports
-- ============================================================

-- Total stock by blood group
CREATE VIEW v_stock_summary AS
SELECT blood_group, SUM(units) AS total_units
FROM blood_inventory
WHERE expires_on >= CURDATE()
GROUP BY blood_group;

-- Eligible donors (3 months since last donation)
CREATE VIEW v_eligible_donors AS
SELECT donor_id, name, blood_group, city, phone
FROM donors
WHERE last_donation IS NULL OR DATEDIFF(CURDATE(), last_donation) >= 90;

-- Expired stock
CREATE VIEW v_expired_stock AS
SELECT * FROM blood_inventory WHERE expires_on < CURDATE();

-- Low stock alert (< 5 units)
CREATE VIEW v_low_stock AS
SELECT blood_group, SUM(units) AS units
FROM blood_inventory
WHERE expires_on >= CURDATE()
GROUP BY blood_group
HAVING units < 5;

-- ============================================================
-- SAMPLE DATA
-- ============================================================

INSERT INTO users (username, password, full_name, role) VALUES
('admin',  'admin123',  'Admin User',    'admin'),
('staff',  'staff123',  'Staff Member',  'staff'),
('doctor', 'doctor123', 'Dr. Smith',     'doctor'),
('donor',  'donor123',  'John Donor',    'donor');

INSERT INTO donors (donor_id, name, age, gender, blood_group, phone, city, last_donation) VALUES
('D0001', 'Rahul Sharma', 28, 'Male',   'O+', '9876543210', 'Mumbai',   '2025-12-15'),
('D0002', 'Priya Patel',  32, 'Female', 'A+', '9123456780', 'Delhi',    '2026-02-10'),
('D0003', 'Arjun Singh',  25, 'Male',   'B-', '9988776655', 'Bangalore','2025-09-22');

INSERT INTO hospitals (hospital_id, name, city, phone, contact_person) VALUES
('H0001', 'Apollo Hospital', 'Mumbai', '022-12345678', 'Dr. Mehta'),
('H0002', 'Fortis Hospital', 'Delhi',  '011-87654321', 'Dr. Roy'),
('H0003', 'Manasa Hospital', 'Delhi',  '011-87654321', 'Dr. John');

INSERT INTO blood_inventory (inventory_id, blood_group, component, units, collected_on, expires_on) VALUES
('B0001', 'O+', 'Whole Blood', 12, '2026-04-15', '2026-05-27'),
('B0002', 'A+', 'Whole Blood',  8, '2026-04-20', '2026-06-01'),
('B0003', 'B-', 'Plasma',       3, '2026-03-10', '2027-03-10'),
('B0004', 'AB-','Whole Blood',  2, '2026-04-25', '2026-06-06'),
('B0005', 'O-', 'Whole Blood',  4, '2026-05-01', '2026-06-12'),
('B0006', 'B+', 'Whole Blood',  5, '2026-05-27', '2026-07-19');

-- ============================================================
-- USEFUL QUERIES
-- ============================================================

-- Q1: Find donors eligible to donate for blood group O+
-- SELECT * FROM v_eligible_donors WHERE blood_group = 'O+';

-- Q2: Total blood units by group
-- SELECT * FROM v_stock_summary;

-- Q3: All pending emergency requests
-- SELECT * FROM blood_requests WHERE priority = 'Emergency' AND status = 'Pending';

-- Q4: Donations in current month
-- SELECT * FROM donations WHERE MONTH(donation_date) = MONTH(CURDATE());

-- Q5: Donor count per blood group
-- SELECT blood_group, COUNT(*) AS donor_count FROM donors GROUP BY blood_group;
