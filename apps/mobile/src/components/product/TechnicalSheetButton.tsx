import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { FileText, ShieldAlert } from 'lucide-react-native';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Text } from '@/components/ui/Text';
import { colors } from '@/design/tokens/colors';
import { productService, selectSafetySheet, selectTechnicalSheet, type PimDocument } from '@/services/product.service';
import { getDeviceDocumentLanguage } from '@/lib/deviceDocumentLanguage';

/** FT and FDS of a Molydal product, each shown only when the PIM has one. */
export function TechnicalSheetButton({ productName, showProductName = false }: { productName: string; showProductName?: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { data, isError, refetch } = useQuery({
    queryKey: ['pim-documents', productName],
    queryFn: () => productService.getPimDocuments(productName),
    enabled: !!productName,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const language = getDeviceDocumentLanguage();
  const technicalSheet = selectTechnicalSheet(data ?? [], language);
  const safetySheet = selectSafetySheet(data ?? [], language);
  const productLine = showProductName ? productName : undefined;
  if (isError) {
    return <DocumentRow label={t('documents.retryLookup')} productName={productName} productLine={productLine} onPress={() => void refetch()} />;
  }
  if (!technicalSheet && !safetySheet) return null;
  const open = (document: PimDocument) => router.push(`/document/${document.id}`);
  return (
    <View>
      {technicalSheet ? (
        <DocumentRow label={t('documents.consultTechnicalSheet')} productName={productName} productLine={productLine}
          language={technicalSheet.language} onPress={() => open(technicalSheet)} />
      ) : null}
      {safetySheet ? (
        <DocumentRow label={t('documents.consultSafetySheet')} productName={productName} productLine={productLine}
          language={safetySheet.language} safety onPress={() => open(safetySheet)} />
      ) : null}
    </View>
  );
}

function DocumentRow({ label, productName, productLine, language, safety = false, onPress }: {
  label: string; productName: string; productLine?: string; language?: string; safety?: boolean; onPress: () => void;
}) {
  const Icon = safety ? ShieldAlert : FileText;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} — ${productName}`}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Icon size={18} color={colors.red} />
      <View style={styles.copy}>
        <Text variant="caption" color={colors.red}>{label}</Text>
        {productLine ? <Text variant="caption" color={colors.ink2}>{productLine}</Text> : null}
      </View>
      {language ? <Text variant="caption" color={colors.ink3}>{language.toUpperCase()}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  pressed: { opacity: 0.65 },
  copy: { flex: 1, gap: 2 },
});
