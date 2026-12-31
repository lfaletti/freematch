import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Modal,
} from 'react-native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import { useAppDispatch, useAppSelector } from '../redux/hooks';
import { setSession, setLanguage, clearSession } from '../redux/slices/sessionSlice';
import { updateProfile, deleteMe } from '../services/userService';
import { colors } from '../theme/colors';
import { storageService } from '../services/storageService';
import CityPicker from '../components/CityPicker';
import RadiusPicker from '../components/RadiusPicker';
import AgeRangePicker from '../components/AgeRangePicker';
import LanguagePicker from '../components/LanguagePicker';
import i18n, { Language, saveLanguage } from '../i18n';

type Props = {
  navigation: NativeStackNavigationProp<any>;
};

const GENDER_OPTIONS = ['man', 'woman', 'other'] as const;
type GenderOption = typeof GENDER_OPTIONS[number];

// Normalize a birth date to the exact YYYY-MM-DD a date input expects. The
// backend serializes born_date as ISO with a timezone (`1995-01-01T00:00:00.000Z`)
// which a native <input type="date"> will NOT render (it only shows plain
// YYYY-MM-DD). Handle both that and the already-clean form.
function toDateInputValue(value?: string | null): string {
  if (!value) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${mo}-${day}`;
}

export default function EditProfileScreen({ navigation }: Props) {
  const dispatch = useAppDispatch();
  const session = useAppSelector((s) => s.session);
  const { t } = useTranslation();

  // Inicializa el idioma desde la sesión (valor persistido del usuario).
  const [language, setLanguageState] = useState<Language>(
    session.language === 'en' ? 'en' : 'es',
  );

  const handleLanguageChange = (lang: Language) => {
    setLanguageState(lang);
    i18n.changeLanguage(lang);
    saveLanguage(lang);
    dispatch(setLanguage(lang));
  };


  const [name, setName] = useState(session.name ?? '');
  const [bio, setBio] = useState(session.bio ?? '');
  const [bornDate, setBornDate] = useState<string>(() => toDateInputValue(session.bornDate));
  const [location, setLocation] = useState(session.location ?? '');
  const [latitude, setLatitude] = useState<number | null>(session.latitude ?? null);
  const [longitude, setLongitude] = useState<number | null>(session.longitude ?? null);
  const [searchRadiusKm, setSearchRadiusKm] = useState(session.searchRadiusKm ?? 50);
  const [ageMin, setAgeMin] = useState(session.ageMin ?? 18);
  const [ageMax, setAgeMax] = useState(session.ageMax ?? 99);
  const [interestsText, setInterestsText] = useState(
    (session.interests ?? []).join(', '),
  );
  const [gender, setGender] = useState<GenderOption | null>(
    (session.gender as GenderOption | null) ?? null,
  );
  const [seekingGenders, setSeekingGenders] = useState<GenderOption[]>(
    (session.seekingGender as GenderOption[]) ?? [],
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // True while the CityPicker dropdown is open → raise this field's z-index so
  // the open list paints above the following sibling fields ("Radio de
  // búsqueda", etc.) instead of appearing behind them on web.
  // Scroll container ref, handed to CityPicker so the location field scrolls
  // itself into view when the suggestion list opens (keeps it above the
  // on-screen keyboard on mobile).
  const scrollRef = useRef<ScrollView>(null);

  // The useState initializers above only read the session ONCE, at mount. If the
  // session gets hydrated after this screen is already mounted (e.g. the user
  // logs back in and the session restores with location/coords, or a background
  // refresh fills them in), the local inputs would keep the stale empty value —
  // so Save would complain the location is required even though it exists in
  // the DB. Re-sync the location/coords fields whenever the session identity or
  // its location payload changes, but only while the user hasn't edited them
  // (dirtyTracking avoids clobbering unsaved typing).
  const sessionLocationKey = `${session.userId}|${session.location ?? ''}|${session.latitude ?? ''}|${session.longitude ?? ''}`;
  useEffect(() => {
    setLocation(session.location ?? '');
    setLatitude(session.latitude ?? null);
    setLongitude(session.longitude ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionLocationKey]);

  // Same re-sync for the birth date: the session stores it as ISO
  // (`1991-06-20T00:00:00.000Z`) while the <input type="date"> only accepts
  // YYYY-MM-DD. Without this, a session refresh (or saving a new date) left the
  // field showing the stale value until a full reload.
  const sessionBornDateKey = `${session.userId}|${session.bornDate ?? ''}`;
  useEffect(() => {
    const normalized = toDateInputValue(session.bornDate);
    if (normalized) setBornDate(normalized);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionBornDateKey]);

  // Account deletion (right to erasure)
  const [deleteVisible, setDeleteVisible] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  const handleSave = async () => {
    setError(null);

    if (!name.trim()) {
      setError(t('editProfile.errName'));
      return;
    }

    if (!location.trim()) {
      setError(t('editProfile.errLocation'));
      return;
    }

    if (!gender) {
      setError(t('editProfile.errGender'));
      return;
    }

    if (seekingGenders.length === 0) {
      setError(t('editProfile.errSeeking'));
      return;
    }

    // Date of birth: optional to change, but if provided it must be a valid
    // YYYY-MM-DD between 18 and 120 years old (same rules as registration).
    if (bornDate.trim()) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(bornDate.trim())) {
        setError(t('editProfile.errBornDateFormat'));
        return;
      }
      const parsed = new Date(bornDate.trim());
      if (isNaN(parsed.getTime())) {
        setError(t('editProfile.errBornDateInvalid'));
        return;
      }
      const age = Math.floor((Date.now() - parsed.getTime()) / (365.25 * 24 * 3600 * 1000));
      if (age < 18) {
        setError(t('editProfile.errUnder18'));
        return;
      }
      if (age > 120) {
        setError(t('editProfile.errAgeInvalid'));
        return;
      }
    }

    const interests = interestsText
      .split(',')
      .map((i: string) => i.trim())
      .filter(Boolean);

    setLoading(true);
    try {
      const updated = await updateProfile({
        name: name.trim(),
        // Send bio always (even when empty): the backend only updates a field
        // when it is !== undefined, so an empty bio must be sent as '' to get
        // cleared — `|| undefined` used to swallow the empty string and the
        // backend kept the old bio.
        bio: bio.trim(),
        bornDate: bornDate.trim() || undefined,
        location: location.trim() || undefined,
        latitude: latitude ?? undefined,
        longitude: longitude ?? undefined,
        searchRadiusKm,
        ageMin,
        ageMax,
        interests: interests.length > 0 ? interests : undefined,
        gender: gender ?? undefined,
        seekingGender: seekingGenders.length > 0 ? seekingGenders : undefined,
        language,
      });

      // Update Redux session so the UI reflects changes immediately
      dispatch(
        setSession({
          userId: session.userId,
          name: updated.name ?? name,
          // PATCH /api/users/me responds with camelCase keys (`photo`, `bornDate`,
          // `phoneNumber`), unlike the DB row shape. Reading updated.photo_url /
          // updated.born_date returned undefined and silently fell back to the
          // stale session value, so the field kept showing the OLD birth date
          // after saving until a full browser reload.
          photo: updated.photo ?? session.photo,
          bio: updated.bio ?? bio,
          // Normalize to YYYY-MM-DD: the API returns the ISO datetime
          // (`1985-11-11T00:00:00.000Z`) and <input type="date"> only accepts
          // the date part.
          bornDate: toDateInputValue(updated.bornDate ?? session.bornDate),
          phoneNumber: updated.phoneNumber ?? session.phoneNumber,
          email: updated.email ?? session.email,
          token: session.token,
          refreshToken: session.refreshToken,
          slot: session.slot,
          location: location.trim(),
          latitude: updated.latitude ?? latitude,
          longitude: updated.longitude ?? longitude,
          searchRadiusKm: updated.searchRadiusKm ?? searchRadiusKm,
          ageMin: updated.ageMin ?? ageMin,
          ageMax: updated.ageMax ?? ageMax,
          interests,
          gender: updated.gender ?? gender,
          seekingGender: updated.seekingGender ?? seekingGenders,
          language,
        }),
      );

      Alert.alert(t('common.success'), t('editProfile.updated'));
      navigation.goBack();
    } catch (err: any) {
      const message = err?.response?.data?.error;
      setError(message ?? t('editProfile.errUpdate'));
    } finally {
      setLoading(false);
    }
  };

  const toggleSeeking = (option: GenderOption) => {
    setSeekingGenders((prev) =>
      prev.includes(option) ? prev.filter((g) => g !== option) : [...prev, option],
    );
  };

  // Permanently deletes the account and all data. The user must type their
  // email (the same one on the account) to confirm — final and irreversible.
  const handleDeleteAccount = async () => {
    const expected = (session.email ?? '').trim().toLowerCase();
    if (deleteConfirmText.trim().toLowerCase() !== expected) {
      setError(t('editProfile.deleteErrEmail'));
      return;
    }

    setDeleting(true);
    setError(null);
    try {
      await deleteMe();
      await storageService.clearAll();
      dispatch(clearSession());
    } catch (err: any) {
      const message = err?.response?.data?.error;
      setError(message ?? t('editProfile.deleteErrFailed'));
      setDeleting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'web' ? undefined : 'padding'}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        scrollEnabled={!deleteVisible}
      >
        <View style={styles.header}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Text style={styles.cancelText}>{t('common.cancel')}</Text>
          </TouchableOpacity>
          <Text style={styles.title}>{t('editProfile.title')}</Text>
          <TouchableOpacity
            style={[styles.saveBtn, loading && styles.saveBtnDisabled]}
            onPress={handleSave}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color={colors.white} size="small" />
            ) : (
              <Text style={styles.saveText}>{t('common.save')}</Text>
            )}
          </TouchableOpacity>
        </View>

        {error && <Text style={styles.error}>{error}</Text>}

        {/* Language */}
        <View style={styles.field}>
          <Text style={styles.label}>{t('language.label')}</Text>
          <LanguagePicker value={language} onChange={handleLanguageChange} />
        </View>

        {/* Gender */}
        <View style={styles.field}>
          <Text style={styles.label}>{t('gender.iAm')}</Text>
          <View style={styles.chipRow}>
            {GENDER_OPTIONS.map((option) => (
              <TouchableOpacity
                key={option}
                style={[styles.chip, gender === option && styles.chipSelected]}
                onPress={() => setGender(option)}
                activeOpacity={0.7}
              >
                <Text style={[styles.chipText, gender === option && styles.chipTextSelected]}>
                  {t(`gender.${option}`)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>{t('gender.interestedIn')}</Text>
          <View style={styles.chipRow}>
            {GENDER_OPTIONS.map((option) => (
              <TouchableOpacity
                key={option}
                style={[styles.chip, seekingGenders.includes(option) && styles.chipSelected]}
                onPress={() => toggleSeeking(option)}
                activeOpacity={0.7}
              >
                <Text style={[styles.chipText, seekingGenders.includes(option) && styles.chipTextSelected]}>
                  {t(`gender.${option}`)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>{t('editProfile.name')}</Text>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder={t('editProfile.namePlaceholder')}
            placeholderTextColor={colors.textMuted}
            autoCapitalize="words"
          />
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>{t('editProfile.bio')}</Text>
          <TextInput
            style={[styles.input, styles.textArea]}
            value={bio}
            onChangeText={setBio}
            placeholder={t('editProfile.bioPlaceholder')}
            placeholderTextColor={colors.textMuted}
            multiline
            numberOfLines={4}
            textAlignVertical="top"
          />
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>{t('editProfile.location')}</Text>
          <CityPicker
            value={location}
            onChange={setLocation}
            onSelectCity={(city) => { setLatitude(city.lat); setLongitude(city.lon); }}
            biasLat={latitude}
            biasLon={longitude}
            /* Suggestions render inline (in flow), pushing the fields below down,
               and the field scrolls itself into view while the list is open. */
            scrollContainerRef={scrollRef}
          />
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>{t('editProfile.radius')}</Text>
          <RadiusPicker value={searchRadiusKm} onChange={setSearchRadiusKm} />
        </View>

        {/* Preferred age range for the swipe deck (min/max of who to show).
            Users pick who they want to see; defaults 18–99. */}
        <View style={styles.field}>
          <Text style={styles.label}>{t('editProfile.ageRange')}</Text>
          <AgeRangePicker
            min={ageMin}
            max={ageMax}
            onChange={(mn, mx) => { setAgeMin(mn); setAgeMax(mx); }}
          />
        </View>

        {/* Date of birth: editable for the age shown on the profile. On web a
            native date input keeps the value as YYYY-MM-DD; on mobile a
            free-text field with the same format requirement. */}
        <View style={styles.field}>
          <Text style={styles.label}>{t('editProfile.dateOfBirth')}</Text>
          {Platform.OS === 'web' ? (
            // @ts-ignore - native web date input
            <input
              type="date"
              value={bornDate}
              onChange={(e: any) => setBornDate(e.target.value)}
              max={new Date(Date.now() - 18 * 365.25 * 24 * 3600 * 1000).toISOString().split('T')[0]}
              style={{
                backgroundColor: colors.surface,
                border: `1px solid ${colors.border}`,
                borderRadius: 12,
                padding: '14px 16px',
                fontSize: 16,
                color: colors.text,
                width: '100%',
                boxSizing: 'border-box',
                outline: 'none',
                colorScheme: 'dark',
              }}
            />
          ) : (
            <TextInput
              style={styles.input}
              placeholder={t('editProfile.dateOfBirthPlaceholder')}
              placeholderTextColor={colors.textMuted}
              value={bornDate}
              onChangeText={setBornDate}
              keyboardType="numeric"
              maxLength={10}
              returnKeyType="next"
            />
          )}
          <Text style={styles.hint}>{t('editProfile.bornDateHint')}</Text>
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>{t('editProfile.interests')}</Text>
          <TextInput
            style={styles.input}
            value={interestsText}
            onChangeText={setInterestsText}
            placeholder={t('editProfile.interestsPlaceholder')}
            placeholderTextColor={colors.textMuted}
          />
          <Text style={styles.hint}>{t('editProfile.interestsHint')}</Text>
        </View>

        {/* Danger zone: account deletion (right to erasure) */}
        <View style={styles.dangerZone}>
          <View style={styles.dangerDivider} />
          <Text style={styles.dangerTitle}>🗑️ {t('editProfile.deleteTitle')}</Text>
          <Text style={styles.dangerText}>{t('editProfile.deleteHint')}</Text>
          <TouchableOpacity
            style={styles.dangerBtn}
            onPress={() => {
              setDeleteConfirmText('');
              setError(null);
              setDeleteVisible(true);
            }}
            activeOpacity={0.85}
          >
            <Text style={styles.dangerBtnText}>{t('editProfile.deleteBtn')}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* Confirm account deletion — final and irreversible */}
      <Modal
        visible={deleteVisible}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => { if (!deleting) setDeleteVisible(false); }}
      >
        {/* Overlay: tap outside closes. The content sits in its own Pressable so
            taps on the dialog (input/buttons) never reach the close handler. */}
        <View style={styles.overlay}>
          <TouchableOpacity style={styles.overlayTouch} activeOpacity={1} onPress={() => { if (!deleting) { setDeleteVisible(false); setError(null); } } } />
          <ScrollView
            contentContainerStyle={styles.dialogScrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.dialogScroll}
          >
            <View style={styles.dialog}>
              <Text style={styles.dialogTitle}>⚠️ {t('editProfile.deleteConfirmTitle')}</Text>
              <Text style={styles.dialogText}>{t('editProfile.deleteConfirmMessage')}</Text>
              <TextInput
                style={styles.deleteInput}
                value={deleteConfirmText}
                onChangeText={setDeleteConfirmText}
                placeholder={t('editProfile.deletePlaceholder')}
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!deleting}
                autoFocus
              />
              {error && <Text style={styles.dialogError}>{error}</Text>}
              <View style={styles.dialogButtons}>
                <TouchableOpacity
                  style={styles.dialogCancel}
                  onPress={() => { setDeleteVisible(false); setError(null); }}
                  disabled={deleting}
                >
                  <Text style={styles.dialogCancelText}>{t('common.cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.dialogDelete, deleting && styles.dialogDeleteDisabled]}
                  onPress={handleDeleteAccount}
                  disabled={deleting}
                >
                  {deleting ? (
                    <ActivityIndicator color={colors.white} size="small" />
                  ) : (
                    <Text style={styles.dialogDeleteText}>{t('editProfile.deleteForever')}</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: 24,
    paddingTop: 60,
    paddingBottom: 48,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 28,
  },
  cancelText: {
    fontSize: 16,
    color: colors.textSecondary,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
  },
  saveBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: colors.primary,
    borderRadius: 10,
  },
  saveBtnDisabled: {
    opacity: 0.6,
  },
  saveText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.white,
  },
  error: {
    color: colors.nope,
    fontSize: 14,
    marginBottom: 16,
    textAlign: 'center',
  },
  field: {
    marginBottom: 24,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  input: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    color: colors.text,
  },
  textArea: {
    height: 100,
    paddingTop: 14,
  },
  hint: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 6,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipSelected: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  chipText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  chipTextSelected: {
    color: colors.white,
  },
  dangerZone: {
    marginTop: 8,
  },
  dangerDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginBottom: 20,
  },
  dangerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.nope,
    marginBottom: 6,
  },
  dangerText: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 19,
    marginBottom: 16,
  },
  dangerBtn: {
    backgroundColor: 'rgba(255,59,48,0.12)',
    borderWidth: 1,
    borderColor: colors.nope,
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
  },
  dangerBtnText: {
    color: colors.nope,
    fontSize: 16,
    fontWeight: '700',
  },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.78)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlayTouch: {
    ...StyleSheet.absoluteFillObject,
  },
  dialogScroll: {
    width: '100%',
    maxWidth: 380,
    maxHeight: '90%',
  },
  dialogScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 28,
  },
  dialog: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    padding: 24,
    width: '100%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 14,
  },
  dialogTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.nope,
    textAlign: 'center',
    marginBottom: 12,
  },
  dialogText: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: 16,
  },
  dialogError: {
    color: colors.nope,
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 12,
    lineHeight: 18,
  },
  deleteInput: {
    backgroundColor: colors.background,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: colors.text,
    marginBottom: 18,
  },
  dialogButtons: {
    flexDirection: 'row',
    gap: 12,
  },
  dialogCancel: {
    flex: 1,
    minHeight: 52,
    paddingVertical: 13,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialogCancelText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  dialogDelete: {
    flex: 1,
    minHeight: 52,
    paddingVertical: 13,
    borderRadius: 10,
    backgroundColor: colors.nope,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialogDeleteDisabled: {
    opacity: 0.6,
  },
  dialogDeleteText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.white,
  },
});
