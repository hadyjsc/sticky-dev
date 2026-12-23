ALTER TABLE todos ADD COLUMN show_on_sticky INTEGER NOT NULL DEFAULT 1 CHECK (show_on_sticky IN (0, 1));
ALTER TABLE code_blocks ADD COLUMN show_on_sticky INTEGER NOT NULL DEFAULT 1 CHECK (show_on_sticky IN (0, 1));
ALTER TABLE attachments ADD COLUMN show_on_sticky INTEGER NOT NULL DEFAULT 1 CHECK (show_on_sticky IN (0, 1));
ALTER TABLE commands ADD COLUMN show_on_sticky INTEGER NOT NULL DEFAULT 1 CHECK (show_on_sticky IN (0, 1));
