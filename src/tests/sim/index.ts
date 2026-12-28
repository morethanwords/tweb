// The methods register themselves: whoever takes the server from here gets all of them
import './methods/messages.ts';
import './methods/updates.ts';
import './methods/files.ts';
import './methods/dialogs.ts';
import './methods/chats.ts';
import './methods/auth.ts';
import './methods/users.ts';
import './methods/boot.ts';
import './methods/saved.ts';
import './methods/stories.ts';
import './methods/rights.ts';
import './methods/migration.ts';
import './methods/reactions.ts';
import './methods/polls.ts';

export {SimServer, SimSession, defineMethods, definePublicMethods, type SimServerOptions, type Params} from './server.ts';
export {World, SimError, toPeer, type PeerKey, type Copy, type DialogState} from './world.ts';
export {addPhoto, addDocument, addWebPage, expireFileReferences} from './media.ts';
export {keyOfName, scenarioIds, type Scenario} from './scenario.ts';
