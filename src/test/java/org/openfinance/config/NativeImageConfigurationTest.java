package org.openfinance.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.aot.hint.MemberCategory.INVOKE_PUBLIC_CONSTRUCTORS;
import static org.springframework.aot.hint.predicate.RuntimeHintsPredicates.reflection;
import static org.springframework.aot.hint.predicate.RuntimeHintsPredicates.resource;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.lang.reflect.Constructor;
import java.net.URL;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.openfinance.dto.AttachmentSummary;
import org.openfinance.service.ai.ChatInput;
import org.openfinance.service.ai.FinancialFact;
import org.openxmlformats.schemas.spreadsheetml.x2006.main.STCellType;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.impl.CTTblImpl;
import org.springframework.aot.hint.RuntimeHints;
import org.springframework.aot.hint.annotation.ReflectiveRuntimeHintsRegistrar;

class NativeImageConfigurationTest {

    @ParameterizedTest
    @ValueSource(strings = {"borrowing-rates.json", "currency-pegs.json", "insee-housing.csv"})
    @DisplayName("The native image includes the offline catalogues used at startup")
    void registersOfflineCatalogue(String catalogue) {
        ClassLoader loader = NativeImageConfiguration.class.getClassLoader();
        RuntimeHints hints = new RuntimeHints();
        new NativeImageConfiguration.Hints().registerHints(hints, loader);

        assertThat(loader.getResource(catalogue))
                .as("Classpath resource %s", catalogue)
                .isNotNull();
        assertThat(hints)
                .as("Native resource %s", catalogue)
                .matches(resource().forResource(catalogue));
    }

    @Test
    @DisplayName("Hibernate can find the attachment summary constructor during native startup")
    void registersAttachmentQueryProjection() throws NoSuchMethodException {
        RuntimeHints hints = new RuntimeHints();
        new AttachmentNativeHints()
                .registerHints(hints, NativeImageConfiguration.class.getClassLoader());

        Constructor<AttachmentSummary> projection =
                AttachmentSummary.class.getDeclaredConstructor(
                        Long.class, String.class, String.class, Long.class, String.class);
        assertThat(hints).matches(reflection().onConstructor(projection));
    }

    @Test
    @DisplayName("Native AI providers can serialize chat turns and financial facts")
    void registersAssistantMessages() {
        RuntimeHints hints = new RuntimeHints();
        new ReflectiveRuntimeHintsRegistrar()
                .registerRuntimeHints(hints, NativeImageConfiguration.class);

        assertThat(hints)
                .matches(reflection().onMethod(ChatInput.Turn.class, "role"))
                .matches(reflection().onMethod(ChatInput.Turn.class, "content"))
                .matches(reflection().onMethod(FinancialFact.class, "amount"));
    }

    @Test
    @DisplayName("The native attachment reader can load PDF fonts and bind Word and Excel schemas")
    void registersDocumentResourcesAndTypes() {
        ClassLoader loader = NativeImageConfiguration.class.getClassLoader();
        RuntimeHints hints = new RuntimeHints();
        new AttachmentNativeHints().registerHints(hints, loader);

        for (String path :
                List.of(
                        "org/apache/pdfbox/resources/afm/Helvetica.afm",
                        "org/apache/pdfbox/resources/glyphlist/glyphlist.txt",
                        "org/apache/fontbox/cmap/Identity-H",
                        "org/apache/poi/schemas/ooxml/system/ooxml/index.xsb",
                        "org/apache/xmlbeans/metadata/system/sXMLSCHEMA/index.xsb")) {
            assertThat(loader.getResource(path)).as(path).isNotNull();
            assertThat(hints).as(path).matches(resource().forResource(path));
        }
        assertThat(hints)
                .matches(
                        reflection()
                                .onType(CTTblImpl.class)
                                .withMemberCategories(INVOKE_PUBLIC_CONSTRUCTORS))
                .matches(reflection().onField(STCellType.Enum.class, "table"));
    }

    @Test
    @DisplayName("The native image packages the Java 2D and ImageIO callbacks for scanned PDFs")
    void includesPdfRenderingCallbacks() throws IOException {
        URL config =
                NativeImageConfiguration.class.getResource(
                        "/META-INF/native-image/org.openfinance/attachment-reader/jni-config.json");
        assertThat(config).isNotNull();
        JsonNode jni = new ObjectMapper().readTree(config);
        assertThat(jni.findValuesAsText("name"))
                .contains(
                        "java.awt.GraphicsEnvironment",
                        "sun.awt.image.ByteComponentRaster",
                        "com.sun.imageio.plugins.jpeg.JPEGImageReader");
    }
}
