/* AppDoor's core for C and C++ (and C# through csharp/AppDoor.cs). Text is UTF-8 ended by a zero. See README.md. */
#ifndef APPDOOR_H
#define APPDOOR_H
#include <stddef.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
#define APPDOOR_VERSION 3
typedef struct AppDoor AppDoor;
typedef struct AppDoorReply AppDoorReply;
typedef struct { uint8_t *ptr; size_t len; size_t cap; } AppDoorText; /* free with appdoor_free */
/* Does one call: appdoor_reply with its answer, return 0; or appdoor_reply with why not, return 1. */
typedef int32_t (*AppDoorDo)(const char *tool, const char *args_json, AppDoorReply *reply, void *user);
/* Asks the person: 0 no, 1 yes, 2 yes confirmed with Windows Hello, 3 nobody can be asked now. */
typedef int32_t (*AppDoorAsk)(const char *ask_json, void *user);
uint32_t appdoor_version(void);
/* settings_file may be NULL (nothing is kept). Both callbacks may be called from any thread until appdoor_close returns; a call that ran out of time may
   still be inside yours after that. On Windows the yes card is AppDoor's own window, not this callback; the manifest's optional "brand"
   ({ name, accent "#RRGGBB", icon "exe" or a .ico under the program's folder, theme auto|light|dark }) sets its name, colour and icon. */
int32_t appdoor_open(const char *manifest_json, const char *settings_file, AppDoorDo work, AppDoorAsk ask, void *user, AppDoor **out, AppDoorText *why);
void appdoor_reply(AppDoorReply *reply, const char *json_or_text);
/* Inside the callback only. may_commit: 1 while the call may still change something; ask right before the write. Always 0 in a dry run, where `tool` ends in "#preview", and when
   the app is asked to check its work, where it ends in "#verify" and the arguments are { args, result }: answer { verified, evidence, reason }. */
int32_t appdoor_may_commit(const AppDoorReply *reply);
/* What the user lets agents reach, for the scopes this tool uses: { name: [ ... ] }. */
AppDoorText appdoor_scopes(const AppDoorReply *reply);
/* One of the manifest's events happened. 0 kept for agents, 2 the user does not let them hear of it, 1 not valid (why). */
int32_t appdoor_emit(const AppDoor *door, const char *event, const char *data_json, AppDoorText *why);
AppDoorText appdoor_get(const AppDoor *door, const char *what); /* "settings", "history", "jobs" or "receipts" */
int32_t appdoor_set(const AppDoor *door, const char *change_json, AppDoorText *why);
void appdoor_close(AppDoor *door);
/* Your program started as "YourApp.exe --mcp" (with --remote too, for a controller on another PC; read here from the command line): call this and exit with what it returns. */
int32_t appdoor_helper(const char *app_id, const char *app_name);
void appdoor_free(AppDoorText text);
#ifdef __cplusplus
}
#endif
#endif
