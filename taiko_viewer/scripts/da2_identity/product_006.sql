CREATE TABLE product.activation (
 run_id uuid PRIMARY KEY REFERENCES product.migration_run,source_run uuid NOT NULL REFERENCES product.migration_run,
 source_digest text NOT NULL, activated_at timestamptz NOT NULL DEFAULT now(), CHECK(run_id<>source_run)
);
GRANT SELECT,INSERT ON product.activation TO da2_product_loader;
