-- migrate:up
CREATE TABLE categories (
  id VARCHAR2(36) PRIMARY KEY,
  merchant_id VARCHAR2(36) NOT NULL,
  name VARCHAR2(50) NOT NULL,
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_categories_merchant FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);
CREATE UNIQUE INDEX ux_categories_merchant_name ON categories (merchant_id, name);

CREATE TABLE products (
  id VARCHAR2(36) PRIMARY KEY,
  merchant_id VARCHAR2(36) NOT NULL,
  category_id VARCHAR2(36) NOT NULL,
  name VARCHAR2(150) NOT NULL,
  sku VARCHAR2(50),
  sell_price NUMBER(12) NOT NULL,
  cost_price NUMBER(12),
  unit VARCHAR2(20),
  description VARCHAR2(1000),
  active NUMBER(1) DEFAULT 1 NOT NULL CHECK (active IN (0,1)),
  stock_current NUMBER(10) DEFAULT 0 NOT NULL,
  unlimited_stock NUMBER(1) DEFAULT 0 NOT NULL CHECK (unlimited_stock IN (0,1)),
  min_stock_threshold NUMBER(10),
  ever_sold NUMBER(1) DEFAULT 0 NOT NULL CHECK (ever_sold IN (0,1)),
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  updated_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_products_merchant FOREIGN KEY (merchant_id) REFERENCES merchants (id),
  CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES categories (id)
);
CREATE UNIQUE INDEX ux_products_merchant_name ON products (merchant_id, name);
CREATE UNIQUE INDEX ux_products_merchant_sku ON products (
  CASE WHEN sku IS NULL THEN NULL ELSE merchant_id END,
  CASE WHEN sku IS NULL THEN NULL ELSE sku END
);
CREATE INDEX ix_products_category ON products (category_id);

CREATE TABLE product_images (
  id VARCHAR2(36) PRIMARY KEY,
  product_id VARCHAR2(36) NOT NULL,
  file_key VARCHAR2(300) NOT NULL,
  url VARCHAR2(500),
  sort_order NUMBER(1) DEFAULT 1 NOT NULL,
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_prodimg_product FOREIGN KEY (product_id) REFERENCES products (id)
);
CREATE INDEX ix_prodimg_product ON product_images (product_id);

CREATE TABLE stock_history (
  id VARCHAR2(36) PRIMARY KEY,
  product_id VARCHAR2(36) NOT NULL,
  merchant_id VARCHAR2(36) NOT NULL,
  movement_type VARCHAR2(12) NOT NULL CHECK (movement_type IN ('IN','SALE','ADJUSTMENT','RELEASE','REFUND')),
  quantity NUMBER(10) NOT NULL,
  stock_before NUMBER(10) NOT NULL,
  stock_after NUMBER(10) NOT NULL,
  actor VARCHAR2(100),
  note VARCHAR2(500),
  order_id VARCHAR2(36),
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_stockhist_product FOREIGN KEY (product_id) REFERENCES products (id)
);
CREATE INDEX ix_stockhist_product ON stock_history (product_id, created_at);

CREATE TABLE orders (
  id VARCHAR2(36) PRIMARY KEY,
  merchant_id VARCHAR2(36) NOT NULL,
  cashier_user_id VARCHAR2(36),
  payment_id VARCHAR2(36),
  order_number VARCHAR2(30) NOT NULL,
  status VARCHAR2(12) DEFAULT 'PENDING' NOT NULL
    CHECK (status IN ('PENDING','PAID','EXPIRED','CANCELLED','REFUNDED')),
  method VARCHAR2(10) NOT NULL CHECK (method IN ('CASH','QRIS')),
  gross_total NUMBER(12) NOT NULL,
  discount NUMBER(12) DEFAULT 0 NOT NULL,
  net_total NUMBER(12) NOT NULL,
  cash_received NUMBER(12),
  change_amount NUMBER(12),
  note VARCHAR2(500),
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  completed_at TIMESTAMP,
  refunded_at TIMESTAMP,
  refund_reason VARCHAR2(500),
  refund_by VARCHAR2(36),
  CONSTRAINT fk_orders_merchant FOREIGN KEY (merchant_id) REFERENCES merchants (id),
  CONSTRAINT fk_orders_cashier FOREIGN KEY (cashier_user_id) REFERENCES users (id),
  CONSTRAINT fk_orders_payment FOREIGN KEY (payment_id) REFERENCES payments (id)
);
CREATE UNIQUE INDEX ux_orders_merchant_number ON orders (merchant_id, order_number);
CREATE INDEX ix_orders_merchant ON orders (merchant_id, created_at);
CREATE INDEX ix_orders_cashier ON orders (cashier_user_id);

CREATE TABLE order_items (
  id VARCHAR2(36) PRIMARY KEY,
  order_id VARCHAR2(36) NOT NULL,
  product_id VARCHAR2(36),
  name VARCHAR2(150) NOT NULL,
  sell_price NUMBER(12) NOT NULL,
  cost_price NUMBER(12),
  quantity NUMBER(10) NOT NULL,
  unit VARCHAR2(20),
  line_total NUMBER(12) NOT NULL,
  CONSTRAINT fk_orderitems_order FOREIGN KEY (order_id) REFERENCES orders (id)
);
CREATE INDEX ix_orderitems_order ON order_items (order_id);

-- migrate:down
DROP TABLE order_items;
DROP TABLE orders;
DROP TABLE stock_history;
DROP TABLE product_images;
DROP TABLE products;
DROP TABLE categories;
