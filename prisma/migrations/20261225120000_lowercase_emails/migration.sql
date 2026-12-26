-- Emails are now stored and looked up in lower case. An address that would clash
-- with another user's is left alone rather than failing the deploy.
UPDATE "User" u SET "email" = LOWER(u."email")
WHERE u."email" <> LOWER(u."email")
  AND NOT EXISTS (
    SELECT 1 FROM "User" o WHERE o."id" <> u."id" AND LOWER(o."email") = LOWER(u."email")
  );
