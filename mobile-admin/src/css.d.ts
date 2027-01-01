// CSS imports are normally declared by expo/types via the generated
// expo-env.d.ts, which does not exist on a fresh clone until Expo is
// started once. These declarations keep `npx tsc --noEmit` passing in
// that state; they merge harmlessly with expo/types when it is present.
declare module '*.css';

declare module '*.module.css' {
  /** **Experimental:** Import styles that can be used with `react-native-web` components, using the `style` prop. */
  export const unstable_styles: { readonly [key: string]: object };

  const classes: { readonly [key: string]: string };
  export default classes;
}
