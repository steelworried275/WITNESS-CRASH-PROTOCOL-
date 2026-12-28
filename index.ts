// Supabase et la reprise d'envoi (TUS) ont besoin d'une classe URL complète sur Android.
import 'react-native-url-polyfill/auto';
import { registerRootComponent } from 'expo';
import App from './App';

registerRootComponent(App);
