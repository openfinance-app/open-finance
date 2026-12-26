package org.openfinance.service.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("Attachment document extraction")
class DocumentTextTest {
    private static final String WORD =
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    private static final String EXCEL =
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    @Test
    void readsOnlyTheRequestedPdfPageAndUsesVisionOnlyIfItLacksText() throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (PDDocument pdf = new PDDocument()) {
            PDPage page = new PDPage();
            pdf.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(pdf, page)) {
                content.beginText();
                content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
                content.newLineAtOffset(20, 200);
                content.showText("Payment ABC-334");
                content.endText();
            }
            pdf.addPage(new PDPage());
            pdf.save(output);
        }
        byte[] bytes = output.toByteArray();
        DocumentText.Page first = DocumentText.read("application/pdf", bytes, 1);
        assertThat(first.pages()).isEqualTo(2);
        assertThat(first.text()).contains("Payment ABC-334");
        assertThat(first.image()).isNull();
        DocumentText.Page second = DocumentText.read("application/pdf", bytes, 2);
        assertThat(second.text()).isNull();
        assertThat(second.type()).isEqualTo("image/png");
        assertThat(second.image()).isNotEmpty();
        assertThrows(IOException.class, () -> DocumentText.read("application/pdf", bytes, 3));
    }

    @Test
    void readsWordAndSpreadsheetContentWithoutEvaluatingFormulas() throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (XWPFDocument doc = new XWPFDocument()) {
            doc.createParagraph().createRun().setText("Invoice A-57");
            doc.write(output);
        }
        assertThat(DocumentText.read(WORD, output.toByteArray(), 1).text())
                .contains("Invoice A-57");
        output.reset();
        try (XSSFWorkbook workbook = new XSSFWorkbook()) {
            org.apache.poi.ss.usermodel.Row row = workbook.createSheet("Expenses").createRow(0);
            row.createCell(0).setCellValue("Rail ticket");
            row.createCell(1).setCellFormula("110+12");
            workbook.write(output);
        }
        assertThat(DocumentText.read(EXCEL, output.toByteArray(), 1).text())
                .contains("Expenses", "A1=Rail ticket")
                .doesNotContain("B1=122", "110+12");
    }

    @Test
    void decodesBankStatementEncodingsAndRejectsUnreadableOrMismatchedData() throws IOException {
        byte[] csv = "Café,5 €".getBytes(Charset.forName("windows-1252"));
        assertThat(DocumentText.read("text/csv", csv, 1).text()).isEqualTo("Café,5 €");
        byte[] utf = "進捗".getBytes(StandardCharsets.UTF_16);
        assertThat(DocumentText.read("text/plain", utf, 1).text()).isEqualTo("進捗");
        assertThrows(IOException.class, () -> DocumentText.read("text/csv", csv, 2));
        assertThrows(
                IOException.class, () -> DocumentText.read("text/plain", new byte[] {0, 0}, 1));
        assertThrows(IOException.class, () -> DocumentText.read("image/png", csv, 1));
        assertThrows(IOException.class, () -> DocumentText.read("text/html", csv, 1));
        assertThrows(
                IOException.class,
                () -> DocumentText.read("text/plain", new byte[DocumentText.MAX_BYTES + 1], 1));
    }

    @Test
    void rejectsOversizeExpandedDocumentsBeforeOpeningThem() throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(output)) {
            zip.putNextEntry(new ZipEntry("word/document.xml"));
            byte[] chunk = new byte[65536];
            for (int i = 0; i < 321; i++) zip.write(chunk);
        }
        assertThrows(IOException.class, () -> DocumentText.read(WORD, output.toByteArray(), 1));
    }
}
