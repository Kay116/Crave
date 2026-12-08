import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BrandHeader } from '@/components/brand-header';
import { DishDetails } from '@/components/dish-details';
import { prefetchDishImages, SmartImage } from '@/components/smart-image';
import { SwipeCard } from '@/components/swipe-card';
import { useCrave } from '@/context/crave-context';
import { getCurrentCoordinates, LocationPermissionError } from '@/services/location';
import { findNearby } from '@/services/nav';
import { findRestaurantsWithPhotos, PlacesConfigurationError, restaurantsToDeck } from '@/services/places';
import { shareDish } from '@/services/sharing';
import { colors, fonts, radius, shadow, spacing } from '@/theme';
import { Dish, SwipeChoice } from '@/types';

type Status = 'loading' | 'permission' | 'error' | 'empty' | 'swiping' | 'done';

const RADIUS_KM = 5;
const DECK_SIZE = 12;

// The main swipe deck: real restaurants near the user, shown through their
// Google Maps food photos. Falls back to the built-in dish deck when Google or
// location is unavailable.
export default function NearMeScreen() {
  const store = useCrave();
  const [status, setStatus] = useState<Status>('loading');
  const [message, setMessage] = useState('');
  const [deck, setDeck] = useState<Dish[]>([]);
  const [index, setIndex] = useState(0);
  const [liked, setLiked] = useState<Dish[]>([]);
  const [details, setDetails] = useState<Dish | null>(null);
  const current = deck[index];

  const load = useCallback(async () => {
    setStatus('loading');
    setMessage('');
    try {
      const origin = await getCurrentCoordinates();
      const places = await findRestaurantsWithPhotos(store.cuisines, origin, RADIUS_KM);
      const next = restaurantsToDeck(places.slice(0, DECK_SIZE));
      setDeck(next);
      setIndex(0);
      setLiked([]);
      setStatus(next.length ? 'swiping' : 'empty');
    } catch (error) {
      if (error instanceof LocationPermissionError) { setStatus('permission'); return; }
      setMessage(error instanceof PlacesConfigurationError || error instanceof Error ? error.message : 'Could not load restaurants.');
      setStatus('error');
    }
  }, [store.cuisines]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    prefetchDishImages(deck.slice(index + 1, index + 3).flatMap((dish) => dish.images.map((image) => image.url)), 4);
  }, [deck, index]);

  const choose = (choice: SwipeChoice) => {
    if (!current) return;
    store.recordSwipe(current.id, choice);
    if (choice === 'like') setLiked((items) => [...items, current]);
    Haptics.impactAsync(choice === 'like' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    if (index >= deck.length - 1) setStatus('done');
    else setIndex((value) => value + 1);
  };

  const useBuiltIn = () => router.replace('/swipe');
  const top = useMemo(() => liked[0] ?? null, [liked]);

  if (status === 'loading') {
    return (
      <SafeAreaView style={styles.safe}>
        <BrandHeader />
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.coral} />
          <Text style={styles.noticeTitle}>Finding restaurants near you…</Text>
          <Text style={styles.noticeText}>Pulling real food photos from Google Maps within {RADIUS_KM} km.</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (status === 'permission' || status === 'error' || status === 'empty') {
    const title = status === 'permission' ? 'Location is turned off' : status === 'empty' ? 'No restaurants with photos nearby' : 'We couldn’t load restaurants';
    const text = status === 'permission'
      ? (Platform.OS === 'web' ? 'Allow location for this site in your browser, then try again.' : 'Allow location access so Crave can show restaurants near you.')
      : status === 'empty' ? 'Try fewer cuisine filters, or swipe the built-in dishes instead.' : message;
    return (
      <SafeAreaView style={styles.safe}>
        <BrandHeader />
        <View style={styles.center}>
          <Text style={styles.noticeIcon}>⌖</Text>
          <Text style={styles.noticeTitle}>{title}</Text>
          <Text style={styles.noticeText}>{text}</Text>
          <Pressable accessibilityRole="button" onPress={() => (status === 'permission' && Platform.OS !== 'web' ? Linking.openSettings() : load())} style={styles.primary}>
            <Text style={styles.primaryText}>{status === 'permission' && Platform.OS !== 'web' ? 'Open settings' : 'Try again'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={useBuiltIn} style={styles.linkBtn}>
            <Text style={styles.linkText}>Swipe built-in dishes instead</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  if (status === 'done') {
    return (
      <SafeAreaView style={styles.safe}>
        <BrandHeader />
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.doneContent}>
          <Text style={styles.kicker}>YOUR CRAVING, FOUND</Text>
          <Text style={styles.heading}>{top ? 'Tonight feels like…' : 'Nothing grabbed you?'}</Text>
          {top ? (
            <>
              <Pressable accessibilityRole="button" accessibilityLabel={`Open ${top.name} in Google Maps`} onPress={() => findNearby(top)} style={styles.hero}>
                <SmartImage uri={top.images[0]?.url ?? top.image} alt={top.images[0]?.alt ?? top.name} style={StyleSheet.absoluteFill} />
                <View style={styles.heroShade} />
                <View style={styles.heroCopy}>
                  <Text style={styles.heroKicker}>{top.restaurant?.category.toUpperCase()}</Text>
                  <Text style={styles.heroName}>{top.name}</Text>
                  <Text style={styles.heroMeta} numberOfLines={2}>{top.description}</Text>
                </View>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => findNearby(top)} style={styles.primary}>
                <Text style={styles.primaryText}>Open in Google Maps  ↗</Text>
              </Pressable>
              {liked.slice(1).map((dish) => (
                <Pressable key={dish.id} accessibilityRole="button" accessibilityLabel={`Open ${dish.name} in Google Maps`} onPress={() => findNearby(dish)} style={styles.row}>
                  <SmartImage uri={dish.images[0]?.url ?? dish.image} alt={dish.name} style={styles.rowImage} />
                  <View style={styles.rowCopy}>
                    <Text style={styles.rowName} numberOfLines={1}>{dish.name}</Text>
                    <Text style={styles.rowMeta} numberOfLines={1}>{dish.description}</Text>
                  </View>
                  <Text style={styles.rowArrow}>↗</Text>
                </Pressable>
              ))}
            </>
          ) : (
            <Text style={styles.noticeText}>Try again with different cuisines, or swipe the built-in dishes.</Text>
          )}
          <Pressable accessibilityRole="button" onPress={load} style={styles.linkBtn}><Text style={styles.linkText}>Swipe again</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => router.push('/friends')} style={styles.linkBtn}><Text style={styles.linkText}>Decide with friends</Text></Pressable>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <BrandHeader />
      <View style={styles.top}>
        <View style={styles.topCopy}>
          <Text style={styles.kicker}>NEAR YOU NOW</Text>
          <Text style={styles.heading}>What looks good?</Text>
        </View>
        <View style={styles.progress}>
          <Text style={styles.progressText}>{Math.min(index + 1, deck.length)} / {deck.length}</Text>
        </View>
      </View>
      <View style={styles.deck}>
        {deck[index + 1] && <View style={styles.behind} />}
        {current && <SwipeCard key={current.id} dish={current} onSwipe={choose} onOpenDetails={() => setDetails(current)} />}
      </View>
      <Text style={styles.hint}>SWIPE LEFT TO PASS  ·  RIGHT TO LIKE  ·  TAP EDGES FOR MORE PHOTOS</Text>
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" accessibilityLabel="Pass" onPress={() => choose('pass')} style={({ pressed }) => [styles.action, styles.pass, pressed && styles.pressed]}>
          <Text style={styles.x}>×</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="I've seen enough, show results" onPress={() => setStatus('done')} style={styles.done}>
          <Text style={styles.doneText}>I’ve seen enough</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Like" onPress={() => choose('like')} style={({ pressed }) => [styles.action, styles.like, pressed && styles.pressed]}>
          <Text style={styles.heart}>♥</Text>
        </Pressable>
      </View>
      <DishDetails
        dish={details}
        visible={details !== null}
        onClose={() => setDetails(null)}
        onFindNearby={(dish) => { setDetails(null); findNearby(dish); }}
        onShare={(dish) => shareDish(dish)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, paddingHorizontal: spacing.lg, backgroundColor: colors.cream },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, paddingBottom: 60 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 5, marginBottom: 10, gap: 12 },
  topCopy: { flex: 1 },
  kicker: { color: colors.coral, fontWeight: '900', fontSize: 10, letterSpacing: 1.8 },
  heading: { color: colors.charcoal, fontSize: 24, fontWeight: '800', marginTop: 3 },
  progress: { backgroundColor: colors.coralSoft, paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.full },
  progressText: { color: colors.coral, fontWeight: '800', fontSize: 12 },
  deck: { flex: 1, position: 'relative', marginHorizontal: 2, marginBottom: 12 },
  behind: { position: 'absolute', backgroundColor: '#E8DCD0', left: 10, right: 10, top: 8, bottom: -7, borderRadius: radius.lg, transform: [{ scale: 0.97 }] },
  hint: { textAlign: 'center', color: colors.muted, fontSize: 9, fontWeight: '800', letterSpacing: 1.1, marginVertical: 8 },
  actions: { minHeight: 78, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 18, paddingBottom: 7 },
  action: { width: 58, height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white, ...shadow },
  pass: { borderWidth: 1, borderColor: colors.line },
  like: { backgroundColor: colors.coral },
  pressed: { transform: [{ scale: 0.93 }] },
  x: { color: colors.muted, fontSize: 38, fontWeight: '300', marginTop: -5 },
  heart: { color: colors.white, fontSize: 24 },
  done: { paddingHorizontal: 4, paddingVertical: 16 },
  doneText: { color: colors.sage, fontWeight: '800', fontSize: 12 },
  noticeIcon: { color: colors.coral, fontSize: 44, fontWeight: '700' },
  noticeTitle: { color: colors.charcoal, fontFamily: fonts.serif, fontWeight: '700', fontSize: 23, marginTop: 12, textAlign: 'center' },
  noticeText: { color: colors.muted, lineHeight: 20, textAlign: 'center', marginTop: 8 },
  primary: { alignSelf: 'stretch', backgroundColor: colors.coral, height: 54, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', marginTop: 22, ...shadow },
  primaryText: { color: colors.white, fontWeight: '800', fontSize: 15 },
  linkBtn: { alignItems: 'center', padding: 14 },
  linkText: { color: colors.sage, fontWeight: '800' },
  doneContent: { paddingTop: 10, paddingBottom: 40 },
  hero: { height: 300, borderRadius: radius.lg, overflow: 'hidden', marginTop: 16, backgroundColor: colors.charcoal },
  heroShade: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(15,12,10,.35)' },
  heroCopy: { position: 'absolute', left: spacing.lg, right: spacing.lg, bottom: spacing.lg },
  heroKicker: { color: '#FFD2C7', fontWeight: '900', fontSize: 10, letterSpacing: 1.5 },
  heroName: { color: colors.white, fontFamily: fonts.serif, fontWeight: '700', fontSize: 30, marginTop: 4 },
  heroMeta: { color: 'rgba(255,255,255,.85)', fontSize: 12, marginTop: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 9, marginTop: 11 },
  rowImage: { width: 56, height: 56, borderRadius: radius.sm },
  rowCopy: { flex: 1 },
  rowName: { color: colors.charcoal, fontFamily: fonts.serif, fontWeight: '700', fontSize: 17 },
  rowMeta: { color: colors.muted, fontSize: 11, marginTop: 3 },
  rowArrow: { color: colors.coral, fontSize: 18, paddingHorizontal: 6 },
});
