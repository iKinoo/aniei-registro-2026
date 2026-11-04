CREATE TABLE `cola_constancias_general` (
    `id` INTEGER NOT NULL,
    `pausada` BOOLEAN NOT NULL DEFAULT true,
    `intervalo_segundos` INTEGER NOT NULL DEFAULT 30,
    `limite_diario` INTEGER NOT NULL DEFAULT 400,
    `siguiente_envio` DATETIME(6) NULL,
    `bloqueada_hasta` DATETIME(6) NULL,
    `motivo_bloqueo` VARCHAR(500) NULL,
    `bloqueo_token` VARCHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    `bloqueo_hasta` DATETIME(6) NULL,
    `ultimo_latido` DATETIME(6) NULL,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

CREATE TABLE `envios_constancias_general` (
    `id_envio` INTEGER NOT NULL AUTO_INCREMENT,
    `folio_registro` VARCHAR(15) NOT NULL,
    `estado` ENUM('PENDIENTE', 'PROCESANDO', 'ENVIADO', 'FALLIDO', 'INCIERTO') NOT NULL DEFAULT 'PENDIENTE',
    `destinatario` VARCHAR(100) NOT NULL,
    `intentos` INTEGER NOT NULL DEFAULT 0,
    `solicitado_por` VARCHAR(15) NOT NULL,
    `fecha_cola` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    `fecha_inicio` DATETIME(6) NULL,
    `fecha_fin` DATETIME(6) NULL,
    `ruta_pdf` VARCHAR(500) NULL,
    `mensaje_id` VARCHAR(255) NULL,
    `ultimo_error` VARCHAR(500) NULL,
    `bloqueo_token` VARCHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    UNIQUE INDEX `envios_constancias_general_folio_registro_key`(`folio_registro`),
    INDEX `envios_constancias_general_estado_fecha_cola_idx`(`estado`, `fecha_cola`),
    PRIMARY KEY (`id_envio`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

CREATE TABLE `intentos_constancias_general` (
    `id_intento` INTEGER NOT NULL AUTO_INCREMENT,
    `id_envio` INTEGER NOT NULL,
    `numero` INTEGER NOT NULL,
    `estado` ENUM('PENDIENTE', 'PROCESANDO', 'ENVIADO', 'FALLIDO', 'INCIERTO') NOT NULL DEFAULT 'PROCESANDO',
    `destinatario` VARCHAR(100) NOT NULL,
    `fecha_inicio` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    `inicio_smtp` DATETIME(6) NULL,
    `fecha_fin` DATETIME(6) NULL,
    `mensaje_id` VARCHAR(255) NULL,
    `respuesta_smtp` VARCHAR(500) NULL,
    `error` VARCHAR(500) NULL,
    INDEX `intentos_constancias_general_inicio_smtp_idx`(`inicio_smtp`),
    UNIQUE INDEX `intentos_constancias_general_id_envio_numero_key`(`id_envio`, `numero`),
    PRIMARY KEY (`id_intento`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

SELECT CHARACTER_SET_NAME, COLLATION_NAME INTO @constancias_charset, @constancias_collation
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'usuarios' AND COLUMN_NAME = 'folio_registro';
SET @constancias_sql = CONCAT('ALTER TABLE `envios_constancias_general` MODIFY `folio_registro` VARCHAR(15) CHARACTER SET ', @constancias_charset, ' COLLATE ', @constancias_collation, ' NOT NULL');
PREPARE constancias_alinear_folio FROM @constancias_sql;
EXECUTE constancias_alinear_folio;
DEALLOCATE PREPARE constancias_alinear_folio;

ALTER TABLE `envios_constancias_general` ADD CONSTRAINT `envios_constancias_general_folio_registro_fkey` FOREIGN KEY (`folio_registro`) REFERENCES `usuarios`(`folio_registro`) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE `intentos_constancias_general` ADD CONSTRAINT `intentos_constancias_general_id_envio_fkey` FOREIGN KEY (`id_envio`) REFERENCES `envios_constancias_general`(`id_envio`) ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO `cola_constancias_general` (`id`, `pausada`, `intervalo_segundos`, `limite_diario`) VALUES (1, true, 30, 400);
