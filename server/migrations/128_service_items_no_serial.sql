-- Codex report (14 Dec): a serial-tracked stock item changed to a service or non-stock item kept serial tracking on,
-- hidden on the form. Only stock items are tracked by serial number; the save now refuses it, and items saved that way
-- before are put right here. Data fix only on rows that break the rule; nothing else changes.
UPDATE item SET serial_tracked = false, serial_prefix = '' WHERE kind <> 'stock' AND serial_tracked;
