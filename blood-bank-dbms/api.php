<?php
// ============================================================
// LifeDrop — REST API
// All endpoints routed via ?action=
// ============================================================

require_once __DIR__ . '/config/db.php';

$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'];
$conn = getDB();

function rows($result) {
    $out = [];
    while ($r = $result->fetch_assoc()) $out[] = $r;
    return $out;
}

function nextId($conn, $table, $idCol, $prefix, $pad = 4) {
    $r = $conn->query("SELECT COUNT(*) AS c FROM $table");
    $n = $r->fetch_assoc()['c'] + 1;
    return $prefix . str_pad($n, $pad, '0', STR_PAD_LEFT);
}

switch ($action) {

// ============================================================
// AUTH
// ============================================================
case 'login':
    $in = getInput();
    $stmt = $conn->prepare("SELECT user_id, username, full_name, role FROM users WHERE username=? AND password=? AND role=?");
    $stmt->bind_param('sss', $in['username'], $in['password'], $in['role']);
    $stmt->execute();
    $u = $stmt->get_result()->fetch_assoc();
    if ($u) sendJSON(['ok' => true, 'user' => $u]);
    sendJSON(['ok' => false, 'error' => 'Invalid credentials'], 401);
    break;

case 'changePassword':
    $in = getInput();
    $stmt = $conn->prepare("SELECT password FROM users WHERE username=?");
    $stmt->bind_param('s', $in['username']);
    $stmt->execute();
    $row = $stmt->get_result()->fetch_assoc();
    if (!$row || $row['password'] !== $in['old']) sendJSON(['ok'=>false,'error'=>'Wrong current password'], 400);
    $stmt = $conn->prepare("UPDATE users SET password=? WHERE username=?");
    $stmt->bind_param('ss', $in['new'], $in['username']);
    $stmt->execute();
    sendJSON(['ok' => true]);
    break;

// ============================================================
// DASHBOARD
// ============================================================
case 'dashboard':
    $donors    = $conn->query("SELECT COUNT(*) c FROM donors")->fetch_assoc()['c'];
    $totalUnits= $conn->query("SELECT IFNULL(SUM(units),0) c FROM blood_inventory WHERE expires_on >= CURDATE()")->fetch_assoc()['c'];
    $pending   = $conn->query("SELECT COUNT(*) c FROM blood_requests WHERE status='Pending'")->fetch_assoc()['c'];
    $emergency = $conn->query("SELECT COUNT(*) c FROM blood_requests WHERE priority='Emergency' AND status='Pending'")->fetch_assoc()['c'];
    $stock     = rows($conn->query("SELECT * FROM v_stock_summary"));
    $low       = rows($conn->query("SELECT * FROM v_low_stock"));
    $recent    = rows($conn->query("SELECT * FROM blood_requests ORDER BY request_date DESC LIMIT 5"));
    sendJSON([
        'totalDonors'=>(int)$donors,'totalUnits'=>(int)$totalUnits,'pending'=>(int)$pending,
        'emergency'=>(int)$emergency,'stock'=>$stock,'low'=>$low,'recent'=>$recent
    ]);
    break;

// ============================================================
// DONORS
// ============================================================
case 'donors.list':
    $q = $_GET['q'] ?? ''; $g = $_GET['group'] ?? '';
    $sql = "SELECT * FROM donors WHERE 1=1";
    if ($q) $sql .= " AND (name LIKE '%".$conn->real_escape_string($q)."%' OR city LIKE '%".$conn->real_escape_string($q)."%')";
    if ($g) $sql .= " AND blood_group='".$conn->real_escape_string($g)."'";
    $sql .= " ORDER BY donor_id";
    sendJSON(rows($conn->query($sql)));
    break;

case 'donors.save':
    $in = getInput();
    if (!empty($in['donor_id'])) {
        $stmt = $conn->prepare("UPDATE donors SET name=?, age=?, gender=?, blood_group=?, phone=?, email=?, city=?, medical_history=?, last_donation=? WHERE donor_id=?");
        $last = $in['last_donation'] ?: null;
        $stmt->bind_param('sissssssss', $in['name'], $in['age'], $in['gender'], $in['blood_group'], $in['phone'], $in['email'], $in['city'], $in['medical_history'], $last, $in['donor_id']);
    } else {
        $id = nextId($conn, 'donors', 'donor_id', 'D');
        $stmt = $conn->prepare("INSERT INTO donors (donor_id, name, age, gender, blood_group, phone, email, city, medical_history, last_donation) VALUES (?,?,?,?,?,?,?,?,?,?)");
        $last = $in['last_donation'] ?: null;
        $stmt->bind_param('ssissssssss', $id, $in['name'], $in['age'], $in['gender'], $in['blood_group'], $in['phone'], $in['email'], $in['city'], $in['medical_history'], $last);
    }
    sendJSON(['ok' => $stmt->execute()]);
    break;

case 'donors.delete':
    $stmt = $conn->prepare("DELETE FROM donors WHERE donor_id=?");
    $stmt->bind_param('s', $_GET['id']);
    sendJSON(['ok' => $stmt->execute()]);
    break;

// ============================================================
// INVENTORY
// ============================================================
case 'inventory.list':
    sendJSON(rows($conn->query("SELECT *, (expires_on < CURDATE()) AS expired, DATEDIFF(expires_on, CURDATE()) AS days_left FROM blood_inventory ORDER BY expires_on")));
    break;

case 'inventory.save':
    $in = getInput();
    if (!empty($in['inventory_id'])) {
        $stmt = $conn->prepare("UPDATE blood_inventory SET blood_group=?, component=?, units=?, collected_on=?, expires_on=? WHERE inventory_id=?");
        $stmt->bind_param('ssisss', $in['blood_group'], $in['component'], $in['units'], $in['collected_on'], $in['expires_on'], $in['inventory_id']);
    } else {
        $id = nextId($conn, 'blood_inventory', 'inventory_id', 'B');
        $stmt = $conn->prepare("INSERT INTO blood_inventory (inventory_id, blood_group, component, units, collected_on, expires_on) VALUES (?,?,?,?,?,?)");
        $stmt->bind_param('sssiss', $id, $in['blood_group'], $in['component'], $in['units'], $in['collected_on'], $in['expires_on']);
    }
    sendJSON(['ok' => $stmt->execute()]);
    break;

case 'inventory.delete':
    $stmt = $conn->prepare("DELETE FROM blood_inventory WHERE inventory_id=?");
    $stmt->bind_param('s', $_GET['id']);
    sendJSON(['ok' => $stmt->execute()]);
    break;

// ============================================================
// DONATIONS
// ============================================================
case 'donations.list':
    sendJSON(rows($conn->query("SELECT dn.*, d.name AS donor_name FROM donations dn JOIN donors d ON dn.donor_id=d.donor_id ORDER BY donation_date DESC")));
    break;

case 'donations.save':
    $in = getInput();
    $id = nextId($conn, 'donations', 'donation_id', 'DN');
    $stmt = $conn->prepare("INSERT INTO donations (donation_id, donor_id, blood_group, units, donation_date, camp_location) VALUES (?,?,?,?,?,?)");
    $stmt->bind_param('sssiss', $id, $in['donor_id'], $in['blood_group'], $in['units'], $in['donation_date'], $in['camp_location']);
    $stmt->execute();

    // Update donor lastDonation
    $stmt2 = $conn->prepare("UPDATE donors SET last_donation=? WHERE donor_id=?");
    $stmt2->bind_param('ss', $in['donation_date'], $in['donor_id']);
    $stmt2->execute();

    // Add to inventory (auto expires after 42 days for Whole Blood)
    $invId = nextId($conn, 'blood_inventory', 'inventory_id', 'B');
    $exp = date('Y-m-d', strtotime($in['donation_date'] . ' +42 days'));
    $stmt3 = $conn->prepare("INSERT INTO blood_inventory (inventory_id, blood_group, component, units, collected_on, expires_on) VALUES (?,?,'Whole Blood',?,?,?)");
    $stmt3->bind_param('ssiss', $invId, $in['blood_group'], $in['units'], $in['donation_date'], $exp);
    $stmt3->execute();

    sendJSON(['ok' => true, 'donation_id' => $id]);
    break;

case 'donations.receipt':
    $stmt = $conn->prepare("SELECT dn.*, d.name AS donor_name FROM donations dn JOIN donors d ON dn.donor_id=d.donor_id WHERE donation_id=?");
    $stmt->bind_param('s', $_GET['id']);
    $stmt->execute();
    sendJSON($stmt->get_result()->fetch_assoc());
    break;

// ============================================================
// APPOINTMENTS
// ============================================================
case 'appointments.list':
    sendJSON(rows($conn->query("SELECT a.*, d.name AS donor_name FROM appointments a JOIN donors d ON a.donor_id=d.donor_id ORDER BY appointment_date")));
    break;

case 'appointments.save':
    $in = getInput();
    $id = nextId($conn, 'appointments', 'appointment_id', 'A');
    $stmt = $conn->prepare("INSERT INTO appointments (appointment_id, donor_id, appointment_date, appointment_time, status) VALUES (?,?,?,?,'Scheduled')");
    $stmt->bind_param('ssss', $id, $in['donor_id'], $in['appointment_date'], $in['appointment_time']);
    sendJSON(['ok' => $stmt->execute()]);
    break;

// ============================================================
// REQUESTS
// ============================================================
case 'requests.list':
    sendJSON(rows($conn->query("SELECT * FROM blood_requests ORDER BY FIELD(priority,'Emergency','Urgent','Normal'), request_date DESC")));
    break;

case 'requests.save':
    $in = getInput();
    $id = nextId($conn, 'blood_requests', 'request_id', 'R');
    $stmt = $conn->prepare("SELECT hospital_id FROM hospitals WHERE name=?");
    $stmt->bind_param('s', $in['hospital_name']);
    $stmt->execute();
    $h = $stmt->get_result()->fetch_assoc();
    $hid = $h['hospital_id'] ?? null;

    $stmt = $conn->prepare("INSERT INTO blood_requests (request_id, hospital_id, hospital_name, patient_name, blood_group, units, priority, status, request_date) VALUES (?,?,?,?,?,?,?,'Pending',CURDATE())");
    $stmt->bind_param('sssssis', $id, $hid, $in['hospital_name'], $in['patient_name'], $in['blood_group'], $in['units'], $in['priority']);
    $stmt->execute();

    if ($in['priority'] === 'Emergency') {
        $msg = "Emergency request from {$in['hospital_name']} — {$in['blood_group']}";
        $conn->query("INSERT INTO notifications (type, message, created_date) VALUES ('alert', '".$conn->real_escape_string($msg)."', CURDATE())");
    }
    sendJSON(['ok' => true, 'request_id' => $id]);
    break;

case 'requests.update':
    $in = getInput();
    $status = $in['status'];

    if ($status === 'Issued') {
        // Fetch request
        $stmt = $conn->prepare("SELECT * FROM blood_requests WHERE request_id=?");
        $stmt->bind_param('s', $in['request_id']);
        $stmt->execute();
        $r = $stmt->get_result()->fetch_assoc();

        // Deduct from inventory (oldest first - FIFO)
        $needed = (int)$r['units'];
        $stocks = rows($conn->query("SELECT * FROM blood_inventory WHERE blood_group='".$conn->real_escape_string($r['blood_group'])."' AND expires_on >= CURDATE() ORDER BY expires_on"));
        foreach ($stocks as $s) {
            if ($needed <= 0) break;
            $take = min($needed, (int)$s['units']);
            $new = (int)$s['units'] - $take;
            if ($new > 0) {
                $conn->query("UPDATE blood_inventory SET units=$new WHERE inventory_id='{$s['inventory_id']}'");
            } else {
                $conn->query("DELETE FROM blood_inventory WHERE inventory_id='{$s['inventory_id']}'");
            }
            $needed -= $take;
        }
    }

    $stmt = $conn->prepare("UPDATE blood_requests SET status=? WHERE request_id=?");
    $stmt->bind_param('ss', $status, $in['request_id']);
    sendJSON(['ok' => $stmt->execute()]);
    break;

// ============================================================
// HOSPITALS
// ============================================================
case 'hospitals.list':
    sendJSON(rows($conn->query("SELECT h.*, (SELECT COUNT(*) FROM blood_requests r WHERE r.hospital_id=h.hospital_id) AS request_count FROM hospitals h ORDER BY hospital_id")));
    break;

case 'hospitals.save':
    $in = getInput();
    if (!empty($in['hospital_id'])) {
        $stmt = $conn->prepare("UPDATE hospitals SET name=?, city=?, phone=?, contact_person=? WHERE hospital_id=?");
        $stmt->bind_param('sssss', $in['name'], $in['city'], $in['phone'], $in['contact_person'], $in['hospital_id']);
    } else {
        $id = nextId($conn, 'hospitals', 'hospital_id', 'H');
        $stmt = $conn->prepare("INSERT INTO hospitals (hospital_id, name, city, phone, contact_person) VALUES (?,?,?,?,?)");
        $stmt->bind_param('sssss', $id, $in['name'], $in['city'], $in['phone'], $in['contact_person']);
    }
    sendJSON(['ok' => $stmt->execute()]);
    break;

case 'hospitals.delete':
    $stmt = $conn->prepare("DELETE FROM hospitals WHERE hospital_id=?");
    $stmt->bind_param('s', $_GET['id']);
    sendJSON(['ok' => $stmt->execute()]);
    break;

// ============================================================
// SEARCH
// ============================================================
case 'search':
    $q = $_GET['q'] ?? ''; $type = $_GET['type'] ?? 'all';
    $like = '%' . $conn->real_escape_string($q) . '%';
    $out = [];

    if ($type === 'all' || $type === 'donors') {
        $out['donors'] = rows($conn->query("SELECT * FROM donors WHERE name LIKE '$like' OR city LIKE '$like' OR blood_group LIKE '$like'"));
    }
    if ($type === 'all' || $type === 'inventory') {
        $out['inventory'] = rows($conn->query("SELECT * FROM blood_inventory WHERE blood_group LIKE '$like' OR component LIKE '$like'"));
    }
    if ($type === 'all' || $type === 'hospitals') {
        $out['hospitals'] = rows($conn->query("SELECT * FROM hospitals WHERE name LIKE '$like' OR city LIKE '$like'"));
    }
    if ($type === 'expired') {
        $out['expired'] = rows($conn->query("SELECT * FROM v_expired_stock"));
    }
    sendJSON($out);
    break;

// ============================================================
// REPORTS
// ============================================================
case 'reports':
    $monthly = rows($conn->query("SELECT DATE_FORMAT(donation_date, '%Y-%m') AS month, SUM(units) AS units FROM donations GROUP BY month ORDER BY month DESC"));
    $byGroup = rows($conn->query("
        SELECT bg.bg AS blood_group,
               (SELECT COUNT(*) FROM donors d WHERE d.blood_group=bg.bg) AS donor_count,
               (SELECT IFNULL(SUM(units),0) FROM blood_inventory i WHERE i.blood_group=bg.bg AND i.expires_on>=CURDATE()) AS units
        FROM (SELECT 'A+' bg UNION SELECT 'A-' UNION SELECT 'B+' UNION SELECT 'B-' UNION SELECT 'AB+' UNION SELECT 'AB-' UNION SELECT 'O+' UNION SELECT 'O-') bg
    "));
    $expired = rows($conn->query("SELECT * FROM v_expired_stock"));
    $totals  = [
        'donors'    => (int)$conn->query("SELECT COUNT(*) c FROM donors")->fetch_assoc()['c'],
        'donations' => (int)$conn->query("SELECT COUNT(*) c FROM donations")->fetch_assoc()['c'],
        'expired'   => (int)$conn->query("SELECT IFNULL(SUM(units),0) c FROM v_expired_stock")->fetch_assoc()['c']
    ];
    $mostNeeded = $conn->query("SELECT bg.bg AS blood_group, IFNULL((SELECT SUM(units) FROM blood_inventory i WHERE i.blood_group=bg.bg AND i.expires_on>=CURDATE()),0) AS units FROM (SELECT 'A+' bg UNION SELECT 'A-' UNION SELECT 'B+' UNION SELECT 'B-' UNION SELECT 'AB+' UNION SELECT 'AB-' UNION SELECT 'O+' UNION SELECT 'O-') bg ORDER BY units ASC LIMIT 1")->fetch_assoc();
    sendJSON(['monthly'=>$monthly,'byGroup'=>$byGroup,'expired'=>$expired,'totals'=>$totals,'mostNeeded'=>$mostNeeded]);
    break;

// ============================================================
// NOTIFICATIONS
// ============================================================
case 'notifications.list':
    sendJSON(rows($conn->query("SELECT * FROM notifications ORDER BY notif_id DESC")));
    break;

case 'notifications.save':
    $in = getInput();
    $stmt = $conn->prepare("INSERT INTO notifications (type, message, created_date) VALUES (?, ?, CURDATE())");
    $stmt->bind_param('ss', $in['type'], $in['message']);
    sendJSON(['ok' => $stmt->execute()]);
    break;

// ============================================================
// EMERGENCY
// ============================================================
case 'emergency':
    $g = $_GET['group'] ?? ''; $c = $_GET['city'] ?? '';
    if (!$g) sendJSON(['stock'=>0,'donors'=>[]]);
    $stock = $conn->query("SELECT IFNULL(SUM(units),0) c FROM blood_inventory WHERE blood_group='".$conn->real_escape_string($g)."' AND expires_on>=CURDATE()")->fetch_assoc()['c'];
    $sql = "SELECT * FROM donors WHERE blood_group='".$conn->real_escape_string($g)."' AND (last_donation IS NULL OR DATEDIFF(CURDATE(), last_donation) >= 90)";
    if ($c) $sql .= " AND city LIKE '%".$conn->real_escape_string($c)."%'";
    sendJSON(['stock'=>(int)$stock, 'donors'=>rows($conn->query($sql)), 'requests'=>rows($conn->query("SELECT * FROM blood_requests WHERE priority='Emergency'"))]);
    break;

default:
    sendJSON(['error' => 'Unknown action: ' . $action], 404);
}
