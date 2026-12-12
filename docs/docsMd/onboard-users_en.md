# Onboard new project members

As a project owner or designer, you can prepare what a new member sees and decide which records they may read or edit. These are two separate decisions: **the map template sets the starting view; roles grant access.** Ask which email address the person will use to sign in and agree on their first task. For example: “Record checks for the North survey, but not for our other surveys.”

If this member will review records, first give them access to the data they need, then turn on **Validator** in their project membership. This does not grant editing rights or switch on [validation](/docs/validation). When appointing the first validator, you can choose the tables or views to review, enable observations, or leave setup for later.

## 1. Prepare the map before adding the person

Open the project, turn on design mode with the pencil, and open the map. Choose the background, visible layers and their order. Set the subproject and project-area filters if needed, then pan and zoom to the area where work should start. Under **Layers → Map template → Save current map as project template**, save the view while online.

There is one template per project. A new member receives the version saved **when their email is first added to the project**, not when they first sign in. Saving again does not reset existing members. Layer styles still follow the project's current settings. Choose an extent and filters suitable for **all** members; hiding a layer is not a way to protect confidential data.

## 2. Choose access before saving

1. In design mode, open **Users** on the project, subproject or place where the person will work. Depending on the [configuration](/docs/configuration), the list is in the form or the navigation tree.
2. Choose **+ (Create new user)**, enter the sign-in email and select a role. No role is preselected. For project-wide access, choose **Reader** or **Writer** on the project. For the North-only example, open **North → Users** instead and choose **Writer** there. Then save. This adds a project member; it does not create a login or send an invitation.
3. A new member added at North gets **Reader (specific)** on the project and **Writer** at North, without ever gaining access to sibling subprojects. For a single place, start from that place’s **Users** list; missing parent roles are added as **Reader (specific)**. To add another place, use the same email there. Existing assignments are not replaced: if the person already has a role at the selected level, their form opens unchanged. See [User roles](/docs/user-roles).

## 3. Send a welcome message and check the first session

Wait for your changes to sync, then contact the person yourself. For example: “Open the app and sign in with the address we agreed on. Choose our project, open North and find the place for your first check.” Send a plain project link if you want them to see the starting map: a link with its own map settings opens that view instead.

Ask them to sign in online, or create their own login with the same address and verify it if prompted. After the first sync, check together: can they open the expected subproject and place? Is editing available where needed? If the project is missing, check the sign-in address and project role. If a place is missing, check the roles on its parents before changing map filters.

Any member can later choose **Layers → Map template → Apply project template** while online. Confirmation replaces their own view with the **latest** template; it changes nobody's roles or map. Before fieldwork, download the required [map areas](/docs/offline-maps) and [files](/docs/offline-files) on the device they will take. The template does not download either.
