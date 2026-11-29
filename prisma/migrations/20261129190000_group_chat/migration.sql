-- Group chat: one flat-wide thread plus per-member read markers. Additive only.
ALTER TABLE "Member" ADD COLUMN "pushChat" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Member" ADD COLUMN "chatLastReadId" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Member" ADD COLUMN "chatSeenAt" TIMESTAMP(3);

CREATE TABLE "ChatMessage" (
    "id" SERIAL NOT NULL,
    "authorId" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ChatMessage_deletedAt_idx" ON "ChatMessage"("deletedAt");

ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "Member"("id") ON DELETE CASCADE ON UPDATE CASCADE;
