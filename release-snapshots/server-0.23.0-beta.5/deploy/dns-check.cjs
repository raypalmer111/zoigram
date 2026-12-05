const dns=require('node:dns/promises');
(async()=>{
 for(const servers of [null,['1.1.1.1','8.8.8.8']]){
  const resolver=new dns.Resolver();if(servers)resolver.setServers(servers);
  const result=await Promise.allSettled([resolver.resolve4('vps-24654da6.vps.ovh.net'),resolver.resolve6('vps-24654da6.vps.ovh.net')]);
  console.log(JSON.stringify({servers:servers||resolver.getServers(),result}));
 }
})().catch(e=>{console.error(e.message);process.exitCode=1});