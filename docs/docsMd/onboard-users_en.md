# Onboard new project members

As a project owner or designer, you can prepare what a new member sees and decide which records they may read or edit. These are two separate decisions: **the map template sets the starting view; roles grant access.** Ask which email address the person will use to sign in and agree on their first task. For example: “Record checks for the North survey, but not for our other surveys.”

## 1. Prepare the map before adding the person

Open the project, turn on design mode with the pencil, and open the map. Choose the background, visible layers and their order. Set the subproject and project-area filters if needed, then pan and zoom to the area where work should start. Under **Layers → Map template → Save current map as project template**, save the view while online.

There is one template per project. A new member receives the version saved **when their email is first added to the project**, not when they first sign in. Saving again does not reset existing members. Layer styles still follow the project's current settings. Choose an extent and filters suitable for **all** members; hiding a layer is not a way to protect confidential data.

## 2. Add the email and set access from the top down

**Before pressing Save:** the add-user dialog asks for an email, not an initial role. A new address starts as **Reader for the whole project**, even if you enter it from a subproject or place. Changing the role afterwards cannot recall data already downloaded. **If even temporary project-wide read access is unacceptable, do not use this dialog for that person.** A map filter or delaying the welcome message is not a safeguard.

1. In design mode, open the project's **Users** list, either in the project form or in the navigation tree, depending on the [configuration](/docs/configuration). Choose **+ (Create new user)**, enter the sign-in email, and save. This creates a project entry, not a login or an invitation email.
2. In the member's form, keep **Reader** if they should read the whole project, or choose **Writer** if they should edit throughout. General roles extend to the levels below.
3. For the North-only example, choose **Reader (specific)** on the project and confirm. This removes the member's lower-level roles. Then open **North → Users**, add the **same email** and choose **Writer** there. They can now work throughout North. For access to selected places only, use a specific role on the subproject too, then assign roles down the chain to the intended places. Set parent roles first so you do not erase the exceptions you just made. See [User roles](/docs/user-roles).

## 3. Send a welcome message and check the first session

Wait for your changes to sync, then contact the person yourself. For example: “Open the app and sign in with the address we agreed on. Choose our project, open North and find the place for your first check.” Send a plain project link if you want them to see the starting map: a link with its own map settings opens that view instead.

Ask them to sign in online, or create their own login with the same address and verify it if prompted. After the first sync, check together: can they open the expected subproject and place? Is editing available where needed? If the project is missing, check the sign-in address and project role. If a place is missing, check the roles on its parents before changing map filters.

Any member can later choose **Layers → Map template → Apply project template** while online. Confirmation replaces their own view with the **latest** template; it changes nobody's roles or map. Before fieldwork, download the required [map areas](/docs/offline-maps) and [files](/docs/offline-files) on the device they will take. The template does not download either.
