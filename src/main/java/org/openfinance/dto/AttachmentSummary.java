package org.openfinance.dto;

/** Projection for choosing a file without reading its contents. */
public record AttachmentSummary(
        Long id, String fileName, String fileType, Long fileSize, String description) {}
