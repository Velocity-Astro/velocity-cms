import type { RouteObject } from 'react-router';
import { ConnectScreen } from '../screens/Connect/ConnectScreen.js';
import { ContactScreen } from '../screens/Contact/ContactScreen.js';
import { DealsScreen } from '../screens/Deals/DealsScreen.js';
import { ContactsScreen } from '../screens/Contacts/ContactsScreen.js';
import { ContentTypeScreen } from '../screens/ContentType/ContentTypeScreen.js';
import { ContentTypesScreen } from '../screens/ContentTypes/ContentTypesScreen.js';
import { ContentListScreen } from '../screens/ContentList/ContentListScreen.js';
import { EntryEditorScreen } from '../screens/EntryEditor/EntryEditorScreen.js';
import { FormScreen } from '../screens/Form/FormScreen.js';
import { FormsScreen } from '../screens/Forms/FormsScreen.js';
import { HomeScreen } from '../screens/Home/HomeScreen.js';
import { MediaScreen } from '../screens/Media/MediaScreen.js';
import { PluginScreenScreen } from '../screens/PluginScreen/PluginScreenScreen.js';
import { PluginsScreen } from '../screens/Plugins/PluginsScreen.js';
import { PeopleScreen } from '../screens/People/PeopleScreen.js';
import { ProfileScreen } from '../screens/Profile/ProfileScreen.js';
import { SettingsScreen } from '../screens/Settings/SettingsScreen.js';
import { TrashScreen } from '../screens/Trash/TrashScreen.js';
import { SignInScreen } from '../screens/SignIn/SignInScreen.js';
import { AdminLayout } from './AdminLayout.js';
import type { EditorDemoBar } from './demo-bar.js';
import type { EditorSetup } from './setup.js';
import { NavigationBridge } from './NavigationBridge.js';
import { RouteError } from './RouteError.js';

/** Every screen and its address. A new screen is added here and in `paths.ts`. */
export function createRoutes(siteName: string, demoBar?: EditorDemoBar, sendsEmail?: boolean, setup?: EditorSetup): RouteObject[] {
  return [
    {
      element: <NavigationBridge />,
      // A fault in the frame itself: the screen says so rather than the router's own page.
      errorElement: <RouteError />,
      children: [
        { path: 'sign-in', element: <SignInScreen siteName={siteName} {...(sendsEmail === false && { sendsEmail })} {...(setup && { setup })} /> },
        // An app asking to be connected: one question, outside the editor's frame.
        { path: 'connect', element: <ConnectScreen siteName={siteName} /> },
        {
          element: <AdminLayout siteName={siteName} {...(demoBar && { demoBar })} />,
          children: [
            {
              // A screen that cannot be drawn says so inside the frame, so the way to every other screen stays.
              errorElement: <RouteError />,
              children: [
            { index: true, element: <HomeScreen siteName={siteName} /> },
            { path: 'people', element: <PeopleScreen /> },
            { path: 'profile', element: <ProfileScreen /> },
            { path: 'media', element: <MediaScreen /> },
            { path: 'trash', element: <TrashScreen /> },
            { path: 'forms', element: <FormsScreen /> },
            { path: 'forms/:formId', element: <FormScreen /> },
            { path: 'contacts', element: <ContactsScreen /> },
            { path: 'contacts/:contactId', element: <ContactScreen /> },
            { path: 'deals', element: <DealsScreen /> },
            { path: 'plugins', element: <PluginsScreen /> },
            { path: 'plugins/:pluginName/:screenId', element: <PluginScreenScreen /> },
            { path: 'settings', element: <SettingsScreen /> },
            { path: 'settings/:area', element: <SettingsScreen /> },
            { path: 'settings/page/:typeKey', element: <SettingsScreen /> },
            { path: 'types', element: <ContentTypesScreen /> },
            { path: 'types/:typeKey', element: <ContentTypeScreen /> },
            { path: 'content/:typeKey', element: <ContentListScreen /> },
            // A new entry has this address too, with `NEW_ENTRY` as its id, so saving it for the
            // first time changes the address without starting the screen again.
            { path: 'content/:typeKey/:entryId', element: <EntryEditorScreen /> },
            // An address the editor has no screen for.
            { path: '*', element: <RouteError isNotFound /> },
              ],
            },
          ],
        },
      ],
    },
  ];
}
