package org.openfinance.service.ai;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.zip.ZipInputStream;
import javax.imageio.ImageIO;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.poi.hwpf.extractor.WordExtractor;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.apache.poi.xwpf.extractor.XWPFWordExtractor;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.openfinance.util.TextFileDecoder;

/** Extract data only. Never run formulas, macros, document actions or external links. */
final class DocumentText {
    static final int MAX_BYTES = 10 * 1024 * 1024;

    private DocumentText() {}

    record Page(String text, int pages, String type, byte[] image) {
        static Page text(String text, int pages) throws IOException {
            if (text.length() > MAX_BYTES || text.indexOf('\0') >= 0)
                throw new IOException("Invalid document text");
            return new Page(text, pages, null, null);
        }
    }

    static Page read(String type, byte[] data, int page) throws IOException {
        if (data.length == 0 || data.length > MAX_BYTES)
            throw new IOException("Invalid file length");
        if ("application/pdf".equals(type)) return pdf(data, page);
        if (page != 1) throw new IOException("Page unavailable");
        if (data.length >= 2 && data[0] == 'P' && data[1] == 'K') checkArchive(data);
        return switch (type) {
            case "text/plain", "text/csv" -> Page.text(TextFileDecoder.decode(data), 1);
            case "application/msword" -> {
                try (WordExtractor doc = new WordExtractor(new ByteArrayInputStream(data))) {
                    yield Page.text(doc.getText(), 1);
                }
            }
            case "application/vnd.openxmlformats-officedocument.wordprocessingml.document" -> {
                try (XWPFDocument doc = new XWPFDocument(new ByteArrayInputStream(data));
                        XWPFWordExtractor extractor = new XWPFWordExtractor(doc)) {
                    yield Page.text(extractor.getText(), 1);
                }
            }
            case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    "application/vnd.ms-excel" -> spreadsheet(data);
            case "image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp" -> image(
                    type, data);
            default -> throw new IOException("Unsupported file type");
        };
    }

    private static Page image(String type, byte[] data) throws IOException {
        String header = new String(data, 0, Math.min(12, data.length), StandardCharsets.ISO_8859_1);
        boolean valid =
                switch (type) {
                    case "image/png" -> header.startsWith("\u0089PNG\r\n\u001a\n");
                    case "image/jpeg", "image/jpg" -> header.startsWith("\u00ff\u00d8\u00ff");
                    case "image/gif" -> header.startsWith("GIF87a") || header.startsWith("GIF89a");
                    case "image/webp" -> header.startsWith("RIFF") && header.endsWith("WEBP");
                    default -> false;
                };
        if (!valid) throw new IOException("Invalid image");
        return new Page(null, 1, "image/jpg".equals(type) ? "image/jpeg" : type, data);
    }

    private static Page pdf(byte[] data, int page) throws IOException {
        try (PDDocument pdf = Loader.loadPDF(data)) {
            int pages = pdf.getNumberOfPages();
            if (page < 1 || page > pages || !pdf.getCurrentAccessPermission().canExtractContent())
                throw new IOException("Page unavailable");
            PDFTextStripper reader = new PDFTextStripper();
            reader.setStartPage(page);
            reader.setEndPage(page);
            reader.setSortByPosition(true);
            String text = reader.getText(pdf);
            if (!text.isBlank()) return Page.text(text, pages);
            // Scans need vision. Render just the requested page at a bounded resolution.
            PDRectangle bounds = pdf.getPage(page - 1).getCropBox();
            float side = Math.max(bounds.getWidth(), bounds.getHeight());
            if (!Float.isFinite(side) || side <= 0) throw new IOException("Invalid page size");
            PDFRenderer renderer = new PDFRenderer(pdf);
            renderer.setSubsamplingAllowed(true);
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            ImageIO.write(
                    renderer.renderImage(page - 1, Math.min(2.5f, 1800f / side)), "png", output);
            if (output.size() > MAX_BYTES) throw new IOException("Scan too large");
            return new Page(null, pages, "image/png", output.toByteArray());
        }
    }

    private static Page spreadsheet(byte[] data) throws IOException {
        StringBuilder text = new StringBuilder();
        DataFormatter formatter = new DataFormatter(Locale.ROOT);
        formatter.setUseCachedValuesForFormulaCells(true);
        try (Workbook workbook = WorkbookFactory.create(new ByteArrayInputStream(data))) {
            for (Sheet sheet : workbook) {
                text.append(sheet.getSheetName()).append('\n');
                for (Row row : sheet) {
                    for (Cell cell : row) {
                        text.append(cell.getAddress())
                                .append('=')
                                .append(formatter.formatCellValue(cell))
                                .append('\t');
                        if (text.length() > MAX_BYTES)
                            throw new IOException("Spreadsheet too large");
                    }
                    text.append('\n');
                }
            }
        }
        return Page.text(text.toString(), 1);
    }

    /** Bound decompression before POI creates an in-memory Office document. */
    private static void checkArchive(byte[] data) throws IOException {
        int entries = 0;
        int remaining = 20 * 1024 * 1024;
        byte[] buffer = new byte[8192];
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(data))) {
            while (zip.getNextEntry() != null) {
                if (++entries > 1000) throw new IOException("Too many document entries");
                int count;
                while ((count = zip.read(buffer)) != -1) {
                    remaining -= count;
                    if (remaining < 0) throw new IOException("Document too large");
                }
            }
        }
    }
}
