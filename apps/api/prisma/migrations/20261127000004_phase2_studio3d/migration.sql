-- Phase 2: 3D & Film Studio (Project.kind + 3D Comment z coordinate)
CREATE TYPE "ProjectKind" AS ENUM ('CANVAS_2D', 'STUDIO_3D');

ALTER TABLE "Project" ADD COLUMN "kind" "ProjectKind" NOT NULL DEFAULT 'CANVAS_2D';
ALTER TABLE "CommentThread" ADD COLUMN "z" DOUBLE PRECISION;
