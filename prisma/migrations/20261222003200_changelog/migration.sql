-- CON-008: announcements can be changelog entries (What's new feed).
-- CreateEnum
CREATE TYPE "AnnouncementPlacement" AS ENUM ('BANNER', 'CHANGELOG');

-- AlterTable
ALTER TABLE "announcements" ADD COLUMN     "placement" "AnnouncementPlacement" NOT NULL DEFAULT 'BANNER';

