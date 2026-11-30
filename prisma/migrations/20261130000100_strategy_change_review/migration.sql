-- An AI review of each mid-month strategy change by the admin or a manager: whether it is right,
-- why, and what it will change (JSON). Empty until the review is written, a few seconds later.
ALTER TABLE "strategy_changes" ADD COLUMN "review" TEXT;
