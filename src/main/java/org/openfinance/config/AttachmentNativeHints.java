package org.openfinance.config;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;
import org.openfinance.dto.AttachmentSummary;
import org.springframework.aot.hint.MemberCategory;
import org.springframework.aot.hint.RuntimeHints;
import org.springframework.aot.hint.RuntimeHintsRegistrar;
import org.springframework.aot.hint.TypeReference;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.core.type.classreading.SimpleMetadataReaderFactory;

/** Support document extraction in the native Docker image. Runs only during AOT processing. */
final class AttachmentNativeHints implements RuntimeHintsRegistrar {
    @Override
    public void registerHints(RuntimeHints hints, ClassLoader classLoader) {
        // Hibernate resolves the JPQL constructor in AttachmentRepository.summaries at startup.
        hints.reflection()
                .registerType(AttachmentSummary.class, MemberCategory.INVOKE_DECLARED_CONSTRUCTORS);

        // The companion jni-config.json covers Java 2D and ImageIO callbacks for scanned PDFs.
        hints.resources().registerPattern("org/apache/pdfbox/resources/*");
        hints.resources().registerPattern("org/apache/fontbox/cmap/*");
        hints.reflection()
                .registerType(
                        TypeReference.of("javax.imageio.spi.ImageReaderWriterSpi"),
                        MemberCategory.INVOKE_PUBLIC_METHODS);
        hints.reflection()
                .registerType(
                        TypeReference.of("sun.java2d.marlin.DMarlinRenderingEngine"),
                        MemberCategory.INVOKE_PUBLIC_CONSTRUCTORS);

        hints.resources().registerPattern("org/apache/poi/ss/formula/function/*.txt");
        hints.resources().registerPattern("org/apache/poi/schemas/ooxml/*.xsb");
        hints.resources().registerPattern("org/apache/xmlbeans/metadata/*.xsb");
        hints.resources().registerResourceBundle("org.apache.xmlbeans.impl.regex.message");
        hints.resources().registerResourceBundle("org.apache.xmlbeans.message");
        for (String schema : List.of("sXMLCONFIG", "sXMLLANG", "sXMLSCHEMA", "sXMLTOOLS")) {
            String holder = "org.apache.xmlbeans.metadata.system." + schema + ".TypeSystemHolder";
            hints.reflection()
                    .registerType(TypeReference.of(holder), type -> type.withField("typeSystem"));
        }
        registerOfficeTypes(hints, classLoader);
    }

    // XMLBeans looks up constructors and enum tables by name according to the document contents.
    // Discover the schemas shipped by poi-ooxml-lite instead of hard-coding one sample's types.
    private void registerOfficeTypes(RuntimeHints hints, ClassLoader classLoader) {
        PathMatchingResourcePatternResolver resolver =
                new PathMatchingResourcePatternResolver(classLoader);
        SimpleMetadataReaderFactory reader = new SimpleMetadataReaderFactory(classLoader);
        String schemas = "classpath*:org/openxmlformats/schemas/**/*";
        try {
            for (Resource resource : resolver.getResources(schemas + "Impl.class")) {
                String name = reader.getMetadataReader(resource).getClassMetadata().getClassName();
                hints.reflection()
                        .registerTypeIfPresent(
                                classLoader, name, MemberCategory.INVOKE_PUBLIC_CONSTRUCTORS);
            }
            for (Resource resource : resolver.getResources(schemas + "$Enum.class")) {
                String name = reader.getMetadataReader(resource).getClassMetadata().getClassName();
                // The lite JAR includes some enum classes without their enclosing schema type.
                String owner = name.substring(0, name.lastIndexOf('$'));
                if (resolver.getResource("classpath:" + owner.replace('.', '/') + ".class")
                        .exists()) {
                    hints.reflection()
                            .registerType(TypeReference.of(name), type -> type.withField("table"));
                }
            }
        } catch (IOException ex) {
            throw new UncheckedIOException("Cannot inspect the Office document schemas", ex);
        }
    }
}
