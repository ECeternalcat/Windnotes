// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useState } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useThemeColors } from "@notesnook/theme";
import Navigation from "../../services/navigation";
import SettingsService from "../../services/settings";
import RemoteVaultSettings from "../../services/windnotes/settings";
import { useSettingStore } from "../../stores/use-setting-store";
import { Button } from "../ui/button";
import Heading from "../ui/typography/heading";
import Paragraph from "../ui/typography/paragraph";

export default function Intro() {
  const { colors } = useThemeColors();
  const loading = useSettingStore((state) => state.isAppLoading);
  const [setup, setSetup] = useState(false);
  const openLocal = () => {
    SettingsService.set({ introCompleted: true });
    Navigation.replace("FluidPanelsView", { initialPage: "home" });
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.primary.background }}>
      {setup ? (
        <RemoteVaultSettings onContinue={openLocal} onBack={() => setSetup(false)} />
      ) : (
        <View testID="notesnook.splashscreen" style={{ flex: 1, justifyContent: "center", alignSelf: "center", width: "100%", maxWidth: 520, padding: 24, gap: 16 }}>
          <Heading extraBold>Welcome to WindNotes</Heading>
          <Paragraph>Your notes live on this device. No account is required. You can connect your own storage now or later to sync an encrypted copy.</Paragraph>
          <Button title="Continue offline" type="accent" onPress={openLocal} />
          <Button title="Set up remote storage" type="secondary" disabled={loading} onPress={() => setSetup(true)} />
        </View>
      )}
    </SafeAreaView>
  );
}
