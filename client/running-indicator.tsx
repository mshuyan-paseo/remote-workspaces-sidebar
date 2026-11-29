import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, View } from "react-native";

/** Live activity, with a static ring when the client requests reduced motion. */
export function RunningIndicator({
  color,
  id,
  label,
}: {
  color: string;
  id: string;
  label: string;
}) {
  const progress = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(true);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (mounted) setReduceMotion(value);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);
  useEffect(() => {
    progress.setValue(0);
    if (reduceMotion) return;
    const animation = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 1000,
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== "web",
        isInteraction: false,
      }),
    );
    animation.start();
    return () => animation.stop();
  }, [progress, reduceMotion]);
  return (
    <View
      testID={id}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      {...(Platform.OS === "web" ? { dataSet: { animating: String(!reduceMotion) } } : {})}
      style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}
    >
      <Animated.View
        testID={`${id}-ring`}
        style={{
          width: 11,
          height: 11,
          borderWidth: 1.5,
          borderRadius: 6,
          borderColor: color,
          borderTopColor: "transparent",
          transform: [
            {
              rotate: progress.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }),
            },
          ],
        }}
      />
    </View>
  );
}
