import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from '@/components/ui/Text';
import { Aura } from '@/components/ui/Aura';
import { ProductDetailHeader } from '@/components/product/ProductDetailHeader';
import { ProductMainCard } from '@/components/product/ProductMainCard';
import {
  ProductSpecs,
  type ProductSpec,
} from '@/components/product/ProductSpecs';
import { AIProductEntry } from '@/components/product/AIProductEntry';
import { PriceRequestCTA } from '@/components/product/PriceRequestCTA';
import { PriceRequestModal } from '@/components/product/PriceRequestModal';
import { ScanPhotoCard } from '@/components/product/ScanPhotoCard';
import { ScanEquivalentsList } from '@/components/product/ScanEquivalentsList';
import { LinkedConversationsList } from '@/components/product/LinkedConversationsList';
import { colors } from '@/design/tokens/colors';
import { scanService, type ScanLinkedConversation } from '@/services/scan.service';
import { chatFreeService } from '@/services/chatFree.service';
import { useAuthStore } from '@/stores/auth.store';
import { productService, selectSafetySheet, selectTechnicalSheet, type PimDocument } from '@/services/product.service';
import { getDeviceDocumentLanguage } from '@/lib/deviceDocumentLanguage';
import { TechnicalSheetCTA } from '@/components/product/TechnicalSheetCTA';

interface ScanDetail {
  id: string;
  scannedProduct: { name: string; brand: string; category: string } | null;
  molydalMatch: {
    name: string;
    reference: string;
    category: string;
    confidence: number;
  } | null;
  equivalents: Array<{
    name: string;
    family: string;
    compatibility: number;
    reason: string;
  }>;
  analysisText: string | null;
  identifiedSpecs: string | null;
  photoUrl: string | null;
  status: string;
  scannedAt: string;
  scanMethod: string;
  location: { lat: number; lng: number; label?: string } | null;
}

function buildSpecs(scan: ScanDetail | null): ProductSpec[] {
  if (!scan?.identifiedSpecs) return [];
  // Parse real specs from scan.identifiedSpecs if the format is structured.
  // Otherwise return an empty array and the UI will hide the Specs section.
  return [];
}

export default function ProductDetailScreen(): React.JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  // Seuls les distributeurs peuvent émettre une demande de prix.
  const isDistributor = useAuthStore((s) => s.user?.role) === 'distributor';
  const [priceModalOpen, setPriceModalOpen] = useState(false);
  const { t } = useTranslation();
  const [scan, setScan] = useState<ScanDetail | null>(null);
  const [conversations, setConversations] = useState<ScanLinkedConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [creatingChat, setCreatingChat] = useState(false);
  const [documents, setDocuments] = useState<PimDocument[]>([]);
  const deletingRef = React.useRef(false);

  useFocusEffect(
    useCallback(() => {
      if (!id) return;
      setLoading(true);
      Promise.all([
        scanService.getById(id).catch(() => null),
        scanService.getLinkedConversations(id).catch(() => []),
      ])
        .then(([s, convs]) => {
          setScan((s as unknown as ScanDetail) ?? null);
          setConversations(convs);
        })
        .finally(() => setLoading(false));
    }, [id]),
  );

  const bestEquiv = scan?.equivalents?.[0];
  const confidence =
    bestEquiv?.compatibility ?? scan?.molydalMatch?.confidence ?? 0;
  const productName = bestEquiv?.name ?? scan?.molydalMatch?.name ?? '';
  const competitorName = scan?.scannedProduct?.name ?? t('product.competitorProductDefault');
  const hasEquivalent = productName.length > 0;
  const allEquivalents = scan?.equivalents ?? [];

  useEffect(() => {
    if (!productName) { setDocuments([]); return; }
    let current = true;
    setDocuments([]);
    void productService.getPimDocuments(productName).then((docs) => { if (current) setDocuments(docs); }).catch(() => { if (current) setDocuments([]); });
    return () => { current = false; };
  }, [productName]);

  const technicalSheet = useMemo(() => {
    return selectTechnicalSheet(documents, getDeviceDocumentLanguage());
  }, [documents]);
  const safetySheet = useMemo(() => {
    return selectSafetySheet(documents, getDeviceDocumentLanguage());
  }, [documents]);

  const handleDelete = () => {
    if (!scan || deletingRef.current) return;
    Alert.alert(t('history.deleteTitle'), t('history.deleteConfirm', { product: competitorName }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'), style: 'destructive',
        onPress: async () => {
          if (deletingRef.current) return;
          deletingRef.current = true;
          try {
            await scanService.delete(scan.id);
            router.back();
          } catch (error) {
            const status = (error as { response?: { status?: number } })?.response?.status;
            Alert.alert(t('history.deleteErrorTitle'), t(status === 409
              ? 'history.deleteLinkedWorkflowError' : 'history.deleteErrorMessage'));
          } finally {
            deletingRef.current = false;
          }
        },
      },
    ]);
  };

  const handleAskAI = async (): Promise<void> => {
    if (!scan?.scannedProduct || creatingChat) return;
    setCreatingChat(true);
    try {
      const conv = await chatFreeService.createProductConversation({
        scannedName: scan.scannedProduct.name,
        scannedBrand: scan.scannedProduct.brand,
        molydalName:
          bestEquiv?.name || scan.molydalMatch?.name || t('product.toBeDetermined'),
        scanId: scan.id,
      });
      router.push(`/chat/${conv.id}`);
    } catch {
      const fallback = await chatFreeService.createConversation(
        scan.scannedProduct.name,
      );
      router.push(`/chat/${fallback.id}`);
    } finally {
      setCreatingChat(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <ProductDetailHeader onBack={() => router.back()} />
        <View style={styles.centered}>
          <Text variant="body" color={colors.ink3}>
            {t('common.loading')}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <Aura
        width={400}
        height={300}
        color={colors.redVivid}
        opacity={0.1}
        style={{ top: -80, left: -50 }}
      />

      <ProductDetailHeader onBack={() => router.back()} onMenu={scan ? handleDelete : undefined} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
      >
        {scan?.photoUrl ? <ScanPhotoCard photoUrl={scan.photoUrl} /> : null}

        {hasEquivalent ? (
          <ProductMainCard
            productName={productName}
            competitorName={competitorName}
            confidence={confidence}
          />
        ) : (
          <View style={styles.emptyState}>
            <Text variant="heading" style={styles.emptyTitle}>
              {t('product.noEquivalentFoundTitle')}
            </Text>
            <Text variant="body" color={colors.ink3} style={styles.emptyBody}>
              {t('product.noEquivalentFoundBody', { competitor: competitorName })}
            </Text>
          </View>
        )}

        <ProductSpecs specs={buildSpecs(scan)} />

        {technicalSheet ? (
          <TechnicalSheetCTA
            label={t('documents.consultTechnicalSheet')}
            subtitle={`${productName} · ${technicalSheet.language.toUpperCase()}`}
            onPress={() => router.push(`/document/${technicalSheet.id}`)}
          />
        ) : null}

        {safetySheet ? (
          <TechnicalSheetCTA
            safety
            label={t('documents.consultSafetySheet')}
            subtitle={`${productName} · ${safetySheet.language.toUpperCase()}`}
            onPress={() => router.push(`/document/${safetySheet.id}`)}
          />
        ) : null}

        {allEquivalents.length > 0 ? (
          <ScanEquivalentsList equivalents={allEquivalents} />
        ) : null}

        {hasEquivalent ? (
          <AIProductEntry
            productName={productName}
            onPress={handleAskAI}
            disabled={creatingChat}
          />
        ) : null}

        <LinkedConversationsList conversations={conversations} />

        {isDistributor ? (
          <PriceRequestCTA onPress={() => setPriceModalOpen(true)} />
        ) : null}
      </ScrollView>

      {isDistributor ? (
        <PriceRequestModal
          visible={priceModalOpen}
          onClose={() => setPriceModalOpen(false)}
          scanId={id}
          product={{
            name: scan?.molydalMatch?.name ?? productName ?? '',
            ref: scan?.molydalMatch?.reference ?? '',
          }}
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.paper1,
    overflow: 'hidden',
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    paddingBottom: 100,
  },
  emptyState: {
    marginHorizontal: 20,
    marginTop: 10,
    padding: 24,
    borderRadius: 20,
    backgroundColor: colors.paper2,
    borderWidth: 1,
    borderColor: 'rgba(26,20,16,0.07)',
    alignItems: 'center',
  },
  emptyTitle: {
    textAlign: 'center',
  },
  emptyBody: {
    textAlign: 'center',
    marginTop: 8,
  },
});
