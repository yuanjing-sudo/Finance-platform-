-- Store the continuous 20-session excess-return outcome alongside its binary sign label.
-- Existing labels are backfilled only when the matching immutable adjusted-price vintages exist.

ALTER TABLE pit_model_labels
  ADD COLUMN IF NOT EXISTS realized_excess_return DOUBLE PRECISION NULL;

WITH candidates AS (
  SELECT
    l.id,
    (fs.close / bs.close - 1.0) - (fb.close / bb.close - 1.0) AS excess_return
  FROM pit_model_labels l
  JOIN pit_model_feature_snapshots f ON f.id = l.snapshot_id
  CROSS JOIN LATERAL (
    SELECT
      (f.feature_payload->>'referenceBarTime')::timestamptz AS base_time,
      CASE WHEN position(':20-session-excess:' IN l.source_record_id) > 0 THEN
        substring(
          l.source_record_id
          FROM position(':20-session-excess:' IN l.source_record_id) + length(':20-session-excess:')
        )::timestamptz
      ELSE NULL END AS future_time
  ) t
  JOIN LATERAL (
    SELECT close FROM research_price_bars
    WHERE permanent_id = f.permanent_id
      AND bar_time = t.base_time
      AND source_vendor = l.source_vendor
      AND adjustment_basis = 'SPLIT_AND_DISTRIBUTION_ADJUSTED'
      AND ingested_at <= l.label_available_at
    ORDER BY ingested_at DESC, adjustment_as_of DESC
    LIMIT 1
  ) bs ON TRUE
  JOIN LATERAL (
    SELECT close FROM research_price_bars
    WHERE permanent_id = f.permanent_id
      AND bar_time = t.future_time
      AND source_vendor = l.source_vendor
      AND adjustment_basis = 'SPLIT_AND_DISTRIBUTION_ADJUSTED'
      AND ingested_at <= l.label_available_at
    ORDER BY ingested_at DESC, adjustment_as_of DESC
    LIMIT 1
  ) fs ON TRUE
  JOIN LATERAL (
    SELECT close FROM research_price_bars
    WHERE ticker = 'SPY'
      AND bar_time = t.base_time
      AND source_vendor = l.source_vendor
      AND adjustment_basis = 'SPLIT_AND_DISTRIBUTION_ADJUSTED'
      AND ingested_at <= l.label_available_at
    ORDER BY ingested_at DESC, adjustment_as_of DESC
    LIMIT 1
  ) bb ON TRUE
  JOIN LATERAL (
    SELECT close FROM research_price_bars
    WHERE ticker = 'SPY'
      AND bar_time = t.future_time
      AND source_vendor = l.source_vendor
      AND adjustment_basis = 'SPLIT_AND_DISTRIBUTION_ADJUSTED'
      AND ingested_at <= l.label_available_at
    ORDER BY ingested_at DESC, adjustment_as_of DESC
    LIMIT 1
  ) fb ON TRUE
  WHERE l.target_definition_version = 'EXCESS_RETURN_POSITIVE_20D_V1'
    AND l.realized_excess_return IS NULL
    AND position(':20-session-excess:' IN l.source_record_id) > 0
    AND bs.close > 0 AND fs.close > 0 AND bb.close > 0 AND fb.close > 0
    AND l.target = CASE
      WHEN ((fs.close / bs.close - 1.0) - (fb.close / bb.close - 1.0)) > 0 THEN 1
      ELSE 0
    END
)
UPDATE pit_model_labels l
SET realized_excess_return = c.excess_return
FROM candidates c
WHERE l.id = c.id
  AND l.realized_excess_return IS NULL;

CREATE INDEX IF NOT EXISTS pit_model_label_return_availability_idx
  ON pit_model_labels (target_definition_version, label_available_at)
  WHERE realized_excess_return IS NOT NULL;
