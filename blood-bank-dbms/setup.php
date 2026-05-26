<?php
// ============================================================
// LifeDrop — Database Setup Script
// Run this once: http://localhost/blood-bank-dbms/setup.php
// Creates the database, tables, views, and inserts sample data.
// ============================================================

define('DB_HOST', 'localhost');
define('DB_USER', 'root');
define('DB_PASS', '');
define('DB_NAME', 'lifedrop_blood_bank');

$conn = new mysqli(DB_HOST, DB_USER, DB_PASS);
if ($conn->connect_error) die("Connection failed: " . $conn->connect_error);

echo "<style>body{font-family:sans-serif;padding:30px;background:#f5f7fa;}h1{color:#d32f2f}.ok{color:#16a34a}.err{color:#dc2626}pre{background:#fff;padding:14px;border-radius:8px;border:1px solid #e5e7eb;}</style>";
echo "<h1>🩸 LifeDrop — Database Setup</h1>";

// Create DB
$conn->query("DROP DATABASE IF EXISTS " . DB_NAME);
if ($conn->query("CREATE DATABASE " . DB_NAME)) {
    echo "<p class='ok'>✓ Database <b>" . DB_NAME . "</b> created.</p>";
} else die("<p class='err'>Failed: " . $conn->error . "</p>");

$conn->select_db(DB_NAME);

// ============================================================
// Tables
// ============================================================
$tables = [
'users' => "CREATE TABLE users (
    user_id      INT AUTO_INCREMENT PRIMARY KEY,
    username     VARCHAR(50) UNIQUE NOT NULL,
    password     VARCHAR(255) NOT NULL,
    full_name    VARCHAR(100) NOT NULL,
    role         ENUM('admin','staff','doctor','donor') NOT NULL,
    email        VARCHAR(100),
    created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)",

'donors' => "CREATE TABLE donors (
    donor_id        VARCHAR(10) PRIMARY KEY,
    name            VARCHAR(100) NOT NULL,
    age             INT CHECK (age BETWEEN 18 AND 65),
    gender          ENUM('Male','Female','Other') NOT NULL,
    blood_group     ENUM('A+','A-','B+','B-','AB+','AB-','O+','O-') NOT NULL,
    phone           VARCHAR(15) NOT NULL,
    email           VARCHAR(100),
    city            VARCHAR(50),
    medical_history TEXT,
    last_donation   DATE,
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)",

'hospitals' => "CREATE TABLE hospitals (
    hospital_id    VARCHAR(10) PRIMARY KEY,
    name           VARCHAR(150) NOT NULL,
    city           VARCHAR(50),
    phone          VARCHAR(20),
    contact_person VARCHAR(100),
    created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)",

'blood_inventory' => "CREATE TABLE blood_inventory (
    inventory_id  VARCHAR(10) PRIMARY KEY,
    blood_group   ENUM('A+','A-','B+','B-','AB+','AB-','O+','O-') NOT NULL,
    component     ENUM('Whole Blood','Plasma','Platelets','RBC') DEFAULT 'Whole Blood',
    units         INT NOT NULL CHECK (units >= 0),
    collected_on  DATE NOT NULL,
    expires_on    DATE NOT NULL
)",

'donations' => "CREATE TABLE donations (
    donation_id    VARCHAR(10) PRIMARY KEY,
    donor_id       VARCHAR(10) NOT NULL,
    blood_group    ENUM('A+','A-','B+','B-','AB+','AB-','O+','O-') NOT NULL,
    units          INT DEFAULT 1,
    donation_date  DATE NOT NULL,
    camp_location  VARCHAR(150),
    FOREIGN KEY (donor_id) REFERENCES donors(donor_id) ON DELETE CASCADE
)",

'appointments' => "CREATE TABLE appointments (
    appointment_id   VARCHAR(10) PRIMARY KEY,
    donor_id         VARCHAR(10) NOT NULL,
    appointment_date DATE NOT NULL,
    appointment_time TIME NOT NULL,
    status           ENUM('Scheduled','Completed','Cancelled') DEFAULT 'Scheduled',
    FOREIGN KEY (donor_id) REFERENCES donors(donor_id) ON DELETE CASCADE
)",

'blood_requests' => "CREATE TABLE blood_requests (
    request_id    VARCHAR(10) PRIMARY KEY,
    hospital_id   VARCHAR(10),
    hospital_name VARCHAR(150),
    patient_name  VARCHAR(100) NOT NULL,
    blood_group   ENUM('A+','A-','B+','B-','AB+','AB-','O+','O-') NOT NULL,
    units         INT NOT NULL,
    priority      ENUM('Normal','Urgent','Emergency') DEFAULT 'Normal',
    status        ENUM('Pending','Approved','Rejected','Issued') DEFAULT 'Pending',
    request_date  DATE NOT NULL,
    FOREIGN KEY (hospital_id) REFERENCES hospitals(hospital_id) ON DELETE SET NULL
)",

'notifications' => "CREATE TABLE notifications (
    notif_id     INT AUTO_INCREMENT PRIMARY KEY,
    type         ENUM('info','alert') DEFAULT 'info',
    message      TEXT NOT NULL,
    created_date DATE NOT NULL
)"
];

foreach ($tables as $name => $sql) {
    if ($conn->query($sql)) echo "<p class='ok'>✓ Table <b>$name</b> created.</p>";
    else echo "<p class='err'>✗ Table $name: " . $conn->error . "</p>";
}

// ============================================================
// Views
// ============================================================
$views = [
'v_stock_summary' => "CREATE VIEW v_stock_summary AS
    SELECT blood_group, SUM(units) AS total_units
    FROM blood_inventory
    WHERE expires_on >= CURDATE()
    GROUP BY blood_group",

'v_eligible_donors' => "CREATE VIEW v_eligible_donors AS
    SELECT donor_id, name, blood_group, city, phone
    FROM donors
    WHERE last_donation IS NULL OR DATEDIFF(CURDATE(), last_donation) >= 90",

'v_expired_stock' => "CREATE VIEW v_expired_stock AS
    SELECT * FROM blood_inventory WHERE expires_on < CURDATE()",

'v_low_stock' => "CREATE VIEW v_low_stock AS
    SELECT blood_group, SUM(units) AS units
    FROM blood_inventory
    WHERE expires_on >= CURDATE()
    GROUP BY blood_group
    HAVING units < 5"
];

foreach ($views as $name => $sql) {
    if ($conn->query($sql)) echo "<p class='ok'>✓ View <b>$name</b> created.</p>";
    else echo "<p class='err'>✗ View $name: " . $conn->error . "</p>";
}

// ============================================================
// Sample data
// ============================================================
$conn->query("INSERT INTO users (username, password, full_name, role) VALUES
    ('admin',  'admin123',  'Admin User',   'admin'),
    ('staff',  'staff123',  'Staff Member', 'staff'),
    ('doctor', 'doctor123', 'Dr. Smith',    'doctor'),
    ('donor',  'donor123',  'John Donor',   'donor')");
echo "<p class='ok'>✓ Sample users inserted.</p>";

$conn->query("INSERT INTO donors (donor_id, name, age, gender, blood_group, phone, email, city, medical_history, last_donation) VALUES
    ('D0001','Rahul Sharma',28,'Male','O+','9876543210','rahul@email.com','Mumbai','None','2025-12-15'),
    ('D0002','Priya Patel',32,'Female','A+','9123456780','priya@email.com','Delhi','None','2026-02-10'),
    ('D0003','Arjun Singh',25,'Male','B-','9988776655','arjun@email.com','Bangalore','None','2025-09-22'),
    ('D0004','Sneha Reddy',29,'Female','AB-','9090909090','sneha@email.com','Mumbai','None',NULL),
    ('D0005','Vikram Joshi',35,'Male','O-','9080706050','vikram@email.com','Pune','None','2026-01-05')");
echo "<p class='ok'>✓ Sample donors inserted.</p>";

$conn->query("INSERT INTO hospitals (hospital_id, name, city, phone, contact_person) VALUES
    ('H0001','Apollo Hospital','Mumbai','022-12345678','Dr. Mehta'),
    ('H0002','Fortis Hospital','Delhi','011-87654321','Dr. Roy'),
    ('H0003','Manipal Hospital','Bangalore','080-11223344','Dr. Iyer')");
echo "<p class='ok'>✓ Sample hospitals inserted.</p>";

$conn->query("INSERT INTO blood_inventory (inventory_id, blood_group, component, units, collected_on, expires_on) VALUES
    ('B0001','O+','Whole Blood',12,'2026-04-15','2026-05-27'),
    ('B0002','A+','Whole Blood',8,'2026-04-20','2026-06-01'),
    ('B0003','B-','Plasma',3,'2026-03-10','2027-03-10'),
    ('B0004','AB-','Whole Blood',2,'2026-04-25','2026-06-06'),
    ('B0005','O-','Whole Blood',4,'2026-05-01','2026-06-12'),
    ('B0006','A+','Platelets',5,'2026-05-05','2026-05-12')");
echo "<p class='ok'>✓ Sample inventory inserted.</p>";

$conn->query("INSERT INTO donations (donation_id, donor_id, blood_group, units, donation_date, camp_location) VALUES
    ('DN0001','D0001','O+',1,'2025-12-15','City Hospital Camp'),
    ('DN0002','D0002','A+',1,'2026-02-10','College Drive'),
    ('DN0003','D0005','O-',1,'2026-01-05','Apollo Hospital')");
echo "<p class='ok'>✓ Sample donations inserted.</p>";

$conn->query("INSERT INTO blood_requests (request_id, hospital_id, hospital_name, patient_name, blood_group, units, priority, status, request_date) VALUES
    ('R0001','H0001','Apollo Hospital','Mr. Kumar','O+',2,'Normal','Pending','2026-05-09'),
    ('R0002','H0002','Fortis Hospital','Mrs. Verma','AB-',1,'Emergency','Pending','2026-05-10')");
echo "<p class='ok'>✓ Sample requests inserted.</p>";

$conn->query("INSERT INTO appointments (appointment_id, donor_id, appointment_date, appointment_time, status) VALUES
    ('A0001','D0001','2026-06-20','10:00:00','Scheduled')");
echo "<p class='ok'>✓ Sample appointments inserted.</p>";

$conn->query("INSERT INTO notifications (type, message, created_date) VALUES
    ('alert','AB- stock is critically low (2 units)','2026-05-10'),
    ('info','Blood Donation Camp on 2026-06-15 at City Hospital','2026-05-08'),
    ('alert','Emergency request from Fortis Hospital — AB-','2026-05-10')");
echo "<p class='ok'>✓ Sample notifications inserted.</p>";

echo "<h2 class='ok'>✅ Setup Complete!</h2>";
echo "<p>Open <a href='index.html'><b>index.html</b></a> to launch the application.</p>";
echo "<p><b>Login credentials:</b></p><pre>";
echo "Admin  → admin / admin123\n";
echo "Staff  → staff / staff123\n";
echo "Doctor → doctor / doctor123\n";
echo "Donor  → donor / donor123";
echo "</pre>";

$conn->close();
