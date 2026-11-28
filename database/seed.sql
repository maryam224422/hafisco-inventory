-- Sample seed data for HAFISCO inventory demo (PostgreSQL)

INSERT INTO categories (category_name, description) VALUES
  ('Electronics', 'Electronic devices and accessories'),
  ('Clothing', 'Apparel and wearables'),
  ('Furniture', 'Office and home furniture'),
  ('Office Supplies', 'Stationery and workplace supplies'),
  ('Accessories', 'General accessories and add-ons'),
  ('Groceries', 'Food and household staples');

INSERT INTO products (
  product_name, product_code, category_id, description, colour, size,
  quantity, minimum_stock_level, buying_price, selling_price
) VALUES
  ('Wireless Mouse', 'ELE-MOUSE-01', 1, 'Ergonomic 2.4GHz wireless mouse', 'Black', NULL, 45, 10, 3500.00, 5500.00),
  ('USB-C Hub', 'ELE-HUB-01', 1, '7-in-1 USB-C multiport adapter', 'Silver', NULL, 8, 10, 8000.00, 12500.00),
  ('Cotton T-Shirt', 'CLT-TS-01', 2, 'Unisex cotton crew-neck tee', 'Navy', 'M', 120, 20, 2500.00, 4500.00),
  ('Office Desk Chair', 'FUR-CHR-01', 3, 'Adjustable mesh back office chair', 'Grey', NULL, 0, 5, 45000.00, 65000.00),
  ('A4 Copy Paper', 'OFF-PAP-01', 4, '500-sheet ream of A4 paper', 'White', 'A4', 60, 15, 3500.00, 4800.00),
  ('Laptop Sleeve', 'ACC-SLV-01', 5, 'Neoprene protective laptop sleeve', 'Charcoal', '15"', 3, 8, 4000.00, 7500.00),
  ('Bluetooth Keyboard', 'ELE-KB-01', 1, 'Compact Bluetooth keyboard', 'White', NULL, 22, 5, 12000.00, 18000.00),
  ('Storage Cabinet', 'FUR-CAB-01', 3, 'Two-door metal storage cabinet', 'Beige', NULL, 4, 3, 55000.00, 78000.00),
  ('Rice', 'GRO-RICE-01', 6, '50kg bag of rice', NULL, '50kg', 10, 2, 50000.00, 60000.00);

INSERT INTO stock_movements (product_id, movement_type, quantity, remarks) VALUES
  (1, 'IN', 45, 'Initial stock'),
  (2, 'IN', 8, 'Initial stock'),
  (3, 'IN', 120, 'Initial stock'),
  (5, 'IN', 60, 'Initial stock'),
  (6, 'IN', 3, 'Initial stock'),
  (7, 'IN', 22, 'Initial stock'),
  (8, 'IN', 4, 'Initial stock'),
  (9, 'IN', 10, 'Initial stock');
