/**
 * Diagnostics → "Crypto benchmark". This route is only in bundles made with EXPO_PUBLIC_CRYPTO_BENCHMARK=true: otherwise
 * metro.config.js leaves this file and src/benchmark out (its path is then not found). The check here is the second line.
 */
import { Redirect } from 'expo-router';
import { BenchmarkScreen } from '../../../src/benchmark/BenchmarkScreen';
import { registerBenchmarkTexts } from '../../../src/benchmark/texts';
import { cryptoBenchmarkEnabled } from '../../../src/config/app-info';
import { ROUTES } from '../../../src/navigation/routes';

export default function CryptoBenchmarkRoute() {
  if (!cryptoBenchmarkEnabled()) return <Redirect href={ROUTES.settings} />;
  registerBenchmarkTexts();
  return <BenchmarkScreen />;
}
