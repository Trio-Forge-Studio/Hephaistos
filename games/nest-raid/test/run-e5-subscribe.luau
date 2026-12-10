--!strict

local RunService = game:GetService("RunService")
local ServerScriptService = game:GetService("ServerScriptService")

type Request = { Service: string, Method: string }
type Context = { OnRequest: ((Request) -> ()) -> () }

return function(context: Context): ()
	assert(RunService:IsServer() and not RunService:IsStudio(), "ProfileStore check needs a non-Studio server context")

	local subscribing = false
	context.OnRequest(function(request: Request): ()
		if request.Service == "MessagingService" and request.Method == "SubscribeAsync" then
			subscribing = true
			coroutine.yield()
		end
	end)

	local adapterModule = ServerScriptService.TS.saves["profile-store"]
	local adapter = require(adapterModule).createProfileStoreAdapter("E5PendingSubscription")
	local coins: number? = nil
	task.spawn(function(): ()
		local profile = assert(adapter:load(123), "could not load new profile")
		coins = profile:read().coins
		profile:release()
	end)

	task.wait(1)
	assert(subscribing, "ProfileStore did not call SubscribeAsync")
	assert(coins == 50, "profile did not load while SubscribeAsync was pending")
	print("@profile-store loaded 50 coins while SubscribeAsync was pending")
	print("@done")
end
