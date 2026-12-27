-- migrate:up
ALTER TABLE order_items ADD (note VARCHAR2(40 CHAR));

-- migrate:down
ALTER TABLE order_items DROP COLUMN note;
