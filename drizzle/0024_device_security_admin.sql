-- Secure executor pairing keys, email codes and passkeys.
-- New pairing keys are stored encrypted so the owner can reveal one again
-- after password, email-code or passkey confirmation. Older hash-only keys
-- remain unrecoverable by design. Revoked links are purged after 72 hours.
ALTER TABLE `deviceLinks` ADD COLUMN `tokenCiphertext` text NULL;
--> statement-breakpoint
ALTER TABLE `deviceLinks` ADD COLUMN `revokedAt` timestamp NULL;
--> statement-breakpoint
UPDATE `deviceLinks` SET `revokedAt` = `updatedAt` WHERE `status` = 'revoked' AND `revokedAt` IS NULL;
--> statement-breakpoint
CREATE TABLE `accountVerificationCodes` (
  `id` int NOT NULL AUTO_INCREMENT,
  `userId` int NOT NULL,
  `purpose` enum('device_security') NOT NULL DEFAULT 'device_security',
  `codeHash` varchar(128) NOT NULL,
  `attempts` int NOT NULL DEFAULT 0,
  `expiresAt` timestamp NOT NULL,
  `consumedAt` timestamp NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
);
--> statement-breakpoint
CREATE TABLE `passkeyCredentials` (
  `id` int NOT NULL AUTO_INCREMENT,
  `userId` int NOT NULL,
  `credentialId` varchar(512) NOT NULL,
  `publicKey` text NOT NULL,
  `signCount` int NOT NULL DEFAULT 0,
  `transports` varchar(255) NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `lastUsedAt` timestamp NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `passkeyCredentials_credentialId_unique` (`credentialId`)
);
--> statement-breakpoint
CREATE TABLE `passkeyChallenges` (
  `id` int NOT NULL AUTO_INCREMENT,
  `userId` int NOT NULL,
  `purpose` enum('registration','authentication') NOT NULL,
  `challengeHash` varchar(128) NOT NULL,
  `expiresAt` timestamp NOT NULL,
  `consumedAt` timestamp NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
);
