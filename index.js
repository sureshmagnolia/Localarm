import { registerRootComponent } from 'expo';
// Registers the background location task (must load before the app, also in headless mode)
import './src/tracker';
import App from './App';

registerRootComponent(App);
