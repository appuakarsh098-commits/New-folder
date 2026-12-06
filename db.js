// Simple file database: all data lives in data/db.json
const fs = require('fs');
const path = require('path');

const FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'db.json');

const EMPTY = {
  users: [],      // customer accounts (passwordHash, cart, couponCode)
  admins: [],     // admin accounts
  foods: [],      // menu items
  coupons: [],    // coupon codes
  addresses: [],  // saved delivery addresses
  orders: [],     // orders with items, totals, address, status
  payments: [],   // payment records (method, reference, amount, status)
  feedback: []    // customer ratings and comments
};

function load() {
  if (!fs.existsSync(FILE)) return structuredClone(EMPTY);
  try {
    return { ...structuredClone(EMPTY), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
  } catch (e) {
    throw new Error(`data/db.json is unreadable: ${e.message}`);
  }
}

let db = load();

// Write to a temp file first, then rename, so a crash never leaves a half-written file
function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, FILE);
}

module.exports = { get: () => db, save, FILE };
