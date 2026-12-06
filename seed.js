// Creates demo data. Running this file directly RESETS the database.
const bcrypt = require('bcryptjs');
const db = require('./db');

// [name, category, description, price, discountPrice, veg(1/0), rating, prepTime(min), image]
const FOODS = [
  ['Margherita Pizza', 'Pizza', 'Tomato, mozzarella & basil', 299, 249, 1, 4.5, 25, '🍕'],
  ['Pepperoni Pizza', 'Pizza', 'Loaded pepperoni & cheese', 399, 339, 0, 4.4, 30, '🍕'],
  ['Veg Burger', 'Burgers', 'Crispy patty, fresh veggies', 149, 129, 1, 4.2, 15, '🍔'],
  ['Chicken Burger', 'Burgers', 'Grilled chicken & cheese', 199, 179, 0, 4.4, 18, '🍔'],
  ['Chicken Biryani', 'Biryani', 'Dum-cooked basmati & spices', 279, 239, 0, 4.7, 35, '🍛'],
  ['Veg Biryani', 'Biryani', 'Aromatic veg biryani & raita', 229, 199, 1, 4.3, 30, '🍛'],
  ['Masala Dosa', 'South Indian', 'Crispy dosa, potato masala', 120, 99, 1, 4.6, 12, '🥞'],
  ['Idli Sambar', 'South Indian', 'Soft idlis, sambar & chutney', 90, 79, 1, 4.5, 10, '🍥'],
  ['Butter Chicken', 'North Indian', 'Creamy gravy with naan', 349, 309, 0, 4.6, 30, '🍗'],
  ['Paneer Butter Masala', 'North Indian', 'Paneer in rich tomato gravy', 289, 259, 1, 4.4, 25, '🧀'],
  ['Chicken Fried Rice', 'Chinese', 'Wok-tossed rice & chicken', 189, 169, 0, 4.3, 20, '🍚'],
  ['Hakka Noodles', 'Chinese', 'Veg noodles, soy & chilli', 159, 139, 1, 4.2, 18, '🍜'],
  ['Chocolate Brownie', 'Desserts', 'Warm brownie with fudge', 149, 129, 1, 4.7, 10, '🍫'],
  ['Vanilla Ice Cream', 'Ice Cream', 'Creamy vanilla cup', 99, 89, 1, 4.4, 5, '🍨'],
  ['Cold Coffee', 'Beverages', 'Chilled coffee with cream', 129, 109, 1, 4.3, 5, '🥤'],
  ['French Fries', 'Fast Food', 'Crispy salted fries', 119, 99, 1, 4.1, 8, '🍟']
];

const COUPONS = [
  { code: 'WELCOME50', type: 'percent', value: 50, minOrder: 0, firstOrderOnly: true },
  { code: 'TASTY20', type: 'percent', value: 20, minOrder: 0 },
  { code: 'FLAT100', type: 'flat', value: 100, minOrder: 499 },
  { code: 'FREEDEL', type: 'free_delivery', value: 0, minOrder: 0 },
  { code: 'FOOD15', type: 'percent', value: 15, minOrder: 0 }
].map(c => ({ ...c, firstOrderOnly: !!c.firstOrderOnly, active: true, expiresAt: null }));

function seed() {
  const d = db.get();
  d.foods = FOODS.map((r, i) => ({
    id: i + 1, name: r[0], category: r[1], description: r[2], price: r[3],
    discountPrice: r[4], veg: !!r[5], rating: r[6], prepTime: r[7], image: r[8], available: true
  }));
  d.coupons = COUPONS;
  d.admins = [{ id: 'A1', email: 'admin@tastebox.com', passwordHash: bcrypt.hashSync('Admin@123', 10) }];
  d.users = [{
    id: 'U1', name: 'Demo User', email: 'demo@tastebox.com', mobile: '9876543210',
    passwordHash: bcrypt.hashSync('Demo@123', 10), createdAt: Date.now(), cart: [], couponCode: null
  }];
  d.addresses = []; d.orders = []; d.payments = []; d.feedback = [];
  db.save();
}

module.exports = { seed };

if (require.main === module) {
  seed();
  console.log(`Database seeded at ${db.FILE}`);
  console.log('Customer: demo@tastebox.com / Demo@123');
  console.log('Admin:    admin@tastebox.com / Admin@123');
}
